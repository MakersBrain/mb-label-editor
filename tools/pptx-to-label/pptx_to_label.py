# SPDX-License-Identifier: AGPL-3.0-or-later
"""Convert each slide of a Canva-exported pptx into a MakersBrain LabelDocument (internal model, mm).

Usage: python3 -I pptx_to_label.py input.pptx output_dir
Writes <stem>.model.json (or <stem> - page N.model.json per slide) and prints what could not be carried over.
Needs Pillow for image crops and flips.
"""
import sys, zipfile, json, hashlib, base64, struct, uuid, posixpath, re, datetime, io, os, copy
from xml.etree import ElementTree as ET
from PIL import Image, ImageOps

sys.stdout.reconfigure(errors="backslashreplace")
A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
P = '{http://schemas.openxmlformats.org/presentationml/2006/main}'
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
REL = '{http://schemas.openxmlformats.org/package/2006/relationships}'
SVGBLIP = '{http://schemas.microsoft.com/office/drawing/2016/SVG/main}svgBlip'
SVGNS = 'http://www.w3.org/2000/svg'
ET.register_namespace('', SVGNS)
ET.register_namespace('xlink', 'http://www.w3.org/1999/xlink')
EMU_PER_MM = 36000
PT_TO_MM = 25.4 / 72
TEXT_INK = {'#000000', '#3D3B3A'}  # near-black: nothing lost while text has no colour field

src, out_dir = sys.argv[1], sys.argv[2]
z = zipfile.ZipFile(src)
stem = re.sub(r'\.pptx$', '', posixpath.basename(src))
# Mangled zip names arrive as surrogate escapes; JSON readers reject lone surrogates.
stem = stem.encode('utf-8', 'surrogateescape').decode('utf-8', 'replace')


def rels(part):
    d, b = posixpath.split(part)
    path = posixpath.join(d, '_rels', b + '.rels')
    if path not in z.namelist():
        return {}
    root = ET.fromstring(z.read(path))
    return {r.get('Id'): posixpath.normpath(posixpath.join(d, r.get('Target'))) for r in root.iter(REL + 'Relationship')}


def resource(name, mime, data):
    return {'id': str(uuid.uuid4()), 'name': name, 'mimeType': mime,
            'sha256': hashlib.sha256(data).hexdigest(), 'data': base64.b64encode(data).decode()}


def flag(node, attr):
    return node is not None and node.get(attr) in ('1', 'true')


# ---- fonts: Canva names each face as its own typeface ("Garet Bold", "Open Sans Italics") ----
def split_face(typeface):
    name, weight, style = typeface, 400, 'normal'
    for suffix, w, s in ((' Bold Italics', 700, 'italic'), (' Italics', None, 'italic'), (' Bold', 700, None),
                         (' Medium', 500, None), (' Light', 300, None)):
        if name.endswith(suffix):
            name = name[: -len(suffix)]
            weight = w or weight
            style = s or style
            break
    return name, weight, style


def eot_to_sfnt(eot):
    eot_size, data_size, version, flags = struct.unpack_from('<IIII', eot, 0)
    if flags & 0x4:
        raise ValueError('MicroType Express compressed EOT is not supported')
    data = bytearray(eot[eot_size - data_size: eot_size])
    if flags & 0x10000000:
        data = bytearray(b ^ 0x50 for b in data)
    return bytes(data)


pres_rels = rels('ppt/presentation.xml')
pres = ET.fromstring(z.read('ppt/presentation.xml'))
all_fonts, font_by_typeface = [], {}
for emb in pres.iter(P + 'embeddedFont'):
    typeface = emb.find(P + 'font').get('typeface')
    for kind in ('regular', 'bold', 'italic', 'boldItalic'):
        node = emb.find(P + kind)
        if node is None:
            continue
        family, weight, style = split_face(typeface)
        if kind in ('bold', 'boldItalic'): weight = 700
        if kind in ('italic', 'boldItalic'): style = 'italic'
        sfnt = eot_to_sfnt(z.read(pres_rels[node.get(R + 'id')]))
        mime = 'font/otf' if sfnt[:4] == b'OTTO' else 'font/ttf'
        font = resource(f'{typeface}.{"otf" if mime == "font/otf" else "ttf"}', mime, sfnt)
        font.update(family=family, weight=weight, style=style)
        all_fonts.append(font)
        font_by_typeface.setdefault(typeface, font)

size = pres.find(P + 'sldSz')
W, H = round(int(size.get('cx')) / EMU_PER_MM, 3), round(int(size.get('cy')) / EMU_PER_MM, 3)
slide_ids = [s.get(R + 'id') for s in pres.iter(P + 'sldId')]
slide_parts = [pres_rels[rid] for rid in slide_ids]


class Xf:
    """Maps a shape's EMU coordinates to page millimetres through any enclosing groups."""

    def __init__(self, ox=0.0, oy=0.0, sx=1.0, sy=1.0):
        self.ox, self.oy, self.sx, self.sy = ox, oy, sx, sy

    def pt(self, x, y):
        return self.ox + x * self.sx, self.oy + y * self.sy

    def child(self, xfrm):
        off, ext = xfrm.find(A + 'off'), xfrm.find(A + 'ext')
        cho, che = xfrm.find(A + 'chOff'), xfrm.find(A + 'chExt')
        gx, gy = self.pt(int(off.get('x')), int(off.get('y')))
        gw, gh = int(ext.get('cx')) * self.sx, int(ext.get('cy')) * self.sy
        cw, ch = int(che.get('cx')) or 1, int(che.get('cy')) or 1
        sx, sy = gw / cw, gh / ch
        return Xf(gx - int(cho.get('x')) * sx, gy - int(cho.get('y')) * sy, sx, sy)


def color_of(fill_parent):
    """(#RRGGBB, alpha 0..1) from a node holding <a:solidFill>, or (None, 1)."""
    c = fill_parent.find(f'{A}solidFill/{A}srgbClr') if fill_parent is not None else None
    if c is None:
        return None, 1.0
    alpha = c.find(A + 'alpha')
    return '#' + c.get('val').upper(), int(alpha.get('val')) / 100000 if alpha is not None else 1.0


def path_commands(cust, flip_h, flip_v, report, name):
    """custGeom paths -> PathCommand list normalised to the shape box (0..1)."""
    commands = []
    for path in cust.iter(A + 'path'):
        pw, ph = int(path.get('w') or 1) or 1, int(path.get('h') or 1) or 1

        def pt(node):
            x, y = int(node.get('x')) / pw, int(node.get('y')) / ph
            return [round(1 - x if flip_h else x, 6), round(1 - y if flip_v else y, 6)]

        for seg in path:
            tag = seg.tag.split('}')[1]
            pts = [pt(p) for p in seg.findall(A + 'pt')]
            if tag == 'moveTo': commands.append({'kind': 'M', 'values': pts[0]})
            elif tag == 'lnTo': commands.append({'kind': 'L', 'values': pts[0]})
            elif tag == 'cubicBezTo': commands.append({'kind': 'C', 'values': pts[0] + pts[1] + pts[2]})
            elif tag == 'quadBezTo': commands.append({'kind': 'Q', 'values': pts[0] + pts[1]})
            elif tag == 'close': commands.append({'kind': 'Z', 'values': []})
            else: report.append(f'{name}: path segment {tag} skipped')
    return commands


def is_box_path(cust):
    """True when the custGeom is just the shape's own rectangle, so dropping it as a clip loses nothing."""
    paths = cust.findall(f'{A}pathLst/{A}path')
    if len(paths) != 1:
        return False
    p = paths[0]
    w, h = int(p.get('w') or 0), int(p.get('h') or 0)
    pts = {(int(n.get('x')), int(n.get('y'))) for n in p.iter(A + 'pt')}
    curves = p.find(A + 'cubicBezTo') is not None or p.find(A + 'arcTo') is not None
    return not curves and pts <= {(0, 0), (w, 0), (w, h), (0, h)}


def inset(node, prefix=''):
    if node is None:
        return 0.0, 0.0, 0.0, 0.0
    return tuple(int(node.get(k) or 0) / 100000 for k in ('l', 't', 'r', 'b'))


def crop_png(data, crop, flip_h, flip_v):
    """crop = (u0, v0, u1, v1) fractions of the source; values outside 0..1 pad with transparency."""
    img = Image.open(io.BytesIO(data))
    img = img.convert('RGBA')
    iw, ih = img.size
    u0, v0, u1, v1 = crop
    box = (round(u0 * iw), round(v0 * ih), round(u1 * iw), round(v1 * ih))
    if box != (0, 0, iw, ih):
        img = img.crop(box)  # Pillow pads outside the source with zeros (transparent)
    if flip_h: img = ImageOps.mirror(img)
    if flip_v: img = ImageOps.flip(img)
    buf = io.BytesIO()
    opaque = img.getextrema()[3][0] == 255
    if opaque:
        img.convert('RGB').save(buf, 'JPEG', quality=92)
        return buf.getvalue(), 'image/jpeg', 'jpg'
    img.save(buf, 'PNG', optimize=True)
    return buf.getvalue(), 'image/png', 'png'


def wrap_svg(data, crop, flip_h, flip_v):
    """Crop and flip an SVG by nesting it in an outer SVG whose viewBox is the visible part."""
    root = ET.fromstring(data)
    vb = root.get('viewBox')
    if vb:
        vx, vy, vw, vh = (float(v) for v in re.split(r'[ ,]+', vb.strip()))
    else:
        vx, vy = 0.0, 0.0
        vw = float(re.sub(r'[a-z%]+$', '', root.get('width', '100')))
        vh = float(re.sub(r'[a-z%]+$', '', root.get('height', '100')))
        root.set('viewBox', f'0 0 {vw} {vh}')
    u0, v0, u1, v1 = crop
    root.set('x', '0'); root.set('y', '0'); root.set('width', str(vw)); root.set('height', str(vh))
    root.set('preserveAspectRatio', 'none')
    outer = ET.Element(f'{{{SVGNS}}}svg', {
        'viewBox': f'{u0 * vw} {v0 * vh} {(u1 - u0) * vw} {(v1 - v0) * vh}', 'preserveAspectRatio': 'none'})
    holder = ET.SubElement(outer, f'{{{SVGNS}}}g')
    if flip_h or flip_v:
        cx, cy = (u0 + u1) / 2 * vw, (v0 + v1) / 2 * vh
        holder.set('transform', f'translate({cx} {cy}) scale({-1 if flip_h else 1} {-1 if flip_v else 1}) translate({-cx} {-cy})')
    holder.append(root)
    return ET.tostring(outer, encoding='utf-8', xml_declaration=True)


def convert_slide(part, page):
    report = []
    elements, resources, media_cache = [], [], {}
    srels = rels(part)
    slide = ET.fromstring(z.read(part))

    def base(name, x, y, w, h, rotation=0.0):
        return {'id': str(uuid.uuid4()), 'name': name,
                'transform': {'x': round(x, 3), 'y': round(y, 3), 'width': round(w, 3), 'height': round(h, 3),
                              'rotation': round(rotation, 3)},
                'zIndex': len(elements), 'visible': True, 'locked': False}

    def media(rid, svg_rid, crop, flip_h, flip_v):
        key = (rid, svg_rid, crop, flip_h, flip_v)
        if key in media_cache:
            return media_cache[key]
        if svg_rid:
            raw, part_name = z.read(srels[svg_rid]), srels[svg_rid]
            changed = crop != (0, 0, 1, 1) or flip_h or flip_v
            data = wrap_svg(raw, crop, flip_h, flip_v) if changed else raw
            res = resource(posixpath.basename(part_name), 'image/svg+xml', data)
        else:
            part_name = srels[rid]
            raw = z.read(part_name)
            ext = part_name.rsplit('.', 1)[-1].lower()
            if crop != (0, 0, 1, 1) or flip_h or flip_v:
                data, mime, ext = crop_png(raw, crop, flip_h, flip_v)
            else:
                data = raw
                mime = {'png': 'image/png', 'jpeg': 'image/jpeg', 'jpg': 'image/jpeg', 'gif': 'image/gif'}.get(ext)
            res = resource(posixpath.basename(part_name).rsplit('.', 1)[0] + '.' + ext, mime, data)
        resources.append(res)
        media_cache[key] = res
        return res

    def image_from_blipfill(blipfill, name, x, y, w, h, rotation, flip_h, flip_v, opacity):
        """Place a blipFill (with srcRect crop and fillRect insets) inside the frame box, baking crop and flip."""
        blip = blipfill.find(A + 'blip')
        svg = blip.find(f'.//{SVGBLIP}')
        sl, st, sr, sb = inset(blipfill.find(A + 'srcRect'))
        fl, ft, fr, fb = inset(blipfill.find(f'{A}stretch/{A}fillRect'))
        if blipfill.find(A + 'tile') is not None:
            report.append(f'{name}: tiled image fill drawn once, stretched')
        # Image rectangle in frame fractions, then the part of it that the frame shows.
        ix0, iy0, ix1, iy1 = fl, ft, 1 - fr, 1 - fb
        vx0, vy0, vx1, vy1 = max(ix0, 0), max(iy0, 0), min(ix1, 1), min(iy1, 1)
        if vx1 <= vx0 or vy1 <= vy0:
            return None
        # Visible frame fractions -> source fractions through the srcRect crop.
        su = lambda fx: sl + (fx - ix0) / (ix1 - ix0) * (1 - sl - sr)
        sv = lambda fy: st + (fy - iy0) / (iy1 - iy0) * (1 - st - sb)
        crop = tuple(round(v, 5) for v in (su(vx0), sv(vy0), su(vx1), sv(vy1)))
        if flip_h: vx0, vx1 = 1 - vx1, 1 - vx0
        if flip_v: vy0, vy1 = 1 - vy1, 1 - vy0
        res = media(blip.get(R + 'embed'), svg.get(R + 'embed') if svg is not None else None, crop, flip_h, flip_v)
        alpha = blip.find(A + 'alphaModFix')
        opacity *= int(alpha.get('amt')) / 100000 if alpha is not None else 1
        el = base(name, x + vx0 * w, y + vy0 * h, (vx1 - vx0) * w, (vy1 - vy0) * h, rotation)
        if svg is not None:
            el.update(type='svg', resourceId=res['id'])
        else:
            el.update(type='image', resourceId=res['id'], fit='stretch')
        if opacity < 0.999: el['opacity'] = round(opacity, 3)
        return el

    def text_element(sp, name, x, y, w, h, rotation, flip_h, flip_v):
        body = sp.find(P + 'txBody')
        bpr = body.find(A + 'bodyPr')
        ins = {k: int(bpr.get(k)) if bpr.get(k) is not None else d
               for k, d in (('lIns', 91440), ('tIns', 45720), ('rIns', 91440), ('bIns', 45720))}
        x += ins['lIns'] / EMU_PER_MM; y += ins['tIns'] / EMU_PER_MM
        w -= (ins['lIns'] + ins['rIns']) / EMU_PER_MM; h -= (ins['tIns'] + ins['bIns']) / EMU_PER_MM
        # Pieces of text with the run properties they were written in; a line break takes the
        # style of the piece before it, a bullet that of its paragraph's first visible run.
        BREAK = object()
        pieces, align, line_space = [], None, None
        for index, p in enumerate(body.findall(A + 'p')):
            ppr = p.find(A + 'pPr')
            visible = [r.find(A + 'rPr') for r in p.findall(A + 'r') if (r.findtext(A + 't') or '').strip()]
            if index: pieces.append(['\n', BREAK])
            if ppr is not None:
                align = align or ppr.get('algn')
                pts = ppr.find(f'{A}lnSpc/{A}spcPts')
                pct = ppr.find(f'{A}lnSpc/{A}spcPct')
                if line_space is None and pts is not None: line_space = ('pts', int(pts.get('val')) / 100)
                if line_space is None and pct is not None: line_space = ('pct', int(pct.get('val')) / 100000)
                bu = ppr.find(A + 'buChar')
                if bu is not None and visible:
                    pieces.append([bu.get('char') + ' ', visible[0]])
                elif ppr.find(A + 'buAutoNum') is not None:
                    report.append(f'{name}: automatic numbering dropped')
            for node in p:
                tag = node.tag.split('}')[1]
                if tag == 'r':
                    t = node.findtext(A + 't') or ''
                    rpr = node.find(A + 'rPr')
                    if rpr is not None and rpr.get('cap') == 'all': t = t.upper()
                    pieces.append([t, rpr])
                elif tag == 'br':
                    pieces.append(['\n', BREAK])
        text = ''.join(t for t, _ in pieces).rstrip()
        if not text.strip():
            return None
        # Trailing blanks go, as from the text; whitespace and breaks take the style before them.
        kept, total, previous = [], 0, None
        for t, rpr in pieces:
            t = t[:max(0, len(text) - total)]
            total += len(t)
            if not t: continue
            if rpr is BREAK or (not t.strip() and previous is not None): rpr = previous if previous is not None else BREAK
            kept.append([t, rpr])
            if rpr is not BREAK: previous = rpr
        first = next((rpr for t, rpr in kept if rpr is not BREAK and t.strip()), None)

        def char_style(rpr, base=None):
            """Every character setting of a run, in the editor's units; what a run leaves out is the box's."""
            latin = rpr.find(A + 'latin') if rpr is not None else None
            typeface = latin.get('typeface') if latin is not None else (base['typeface'] if base else None)
            size = rpr.get('sz') if rpr is not None else None
            sz_pt = int(size) / 100 if size else (base['sz_pt'] if base else 18)
            family, weight, face_style = split_face(typeface) if typeface else ('sans-serif', 400, 'normal')
            if flag(rpr, 'b'): weight = max(weight, 700)
            font = font_by_typeface.get(typeface)
            spc = rpr.get('spc') if rpr is not None else None
            return {
                'typeface': typeface, 'sz_pt': sz_pt,
                'fontFamily': family, 'fontWeight': weight, 'fontResourceId': font['id'] if font else None,
                'fontSize': round(sz_pt * PT_TO_MM, 3),
                'color': (color_of(rpr)[0] if rpr is not None else None) or '#000000',
                'fontStyle': 'italic' if face_style == 'italic' or flag(rpr, 'i') else 'normal',
                'underline': rpr is not None and rpr.get('u') not in (None, 'none'),
                'letterSpacing': round(int(spc) / 100 * PT_TO_MM, 3) if spc else 0,
            }

        box = char_style(first)
        sz_pt = box['sz_pt']
        family, weight = box['fontFamily'], box['fontWeight']
        italic, underline = box['fontStyle'] == 'italic', box['underline']
        first_colour = box['color']

        def own(style):
            """What a run sets apart from the box; the face's three fields go together."""
            run = {}
            face = ('fontFamily', 'fontWeight', 'fontResourceId')
            if any(style[k] != box[k] for k in face):
                run.update({k: style[k] for k in face if style[k] is not None})
            for k in ('fontSize', 'color', 'fontStyle', 'underline', 'letterSpacing'):
                if style[k] != box[k]: run[k] = style[k]
            return run

        runs = []
        for t, rpr in kept:
            style = own(char_style(rpr, box)) if rpr is not BREAK else (runs[-1][1] if runs else {})
            if runs and runs[-1][1] == style: runs[-1][0] += t
            else: runs.append([t, style])
        if flip_h or flip_v:
            report.append(f'{name}: flipped text box drawn unflipped')
        el = base(name, x, y, w, h, rotation)
        el.update(type='text', text=text, fontFamily=family, fontSize=round(sz_pt * PT_TO_MM, 3), fontWeight=weight,
                  horizontalAlign={'ctr': 'center', 'r': 'right'}.get(align, 'left'),
                  verticalAlign={'ctr': 'middle', 'b': 'bottom'}.get(bpr.get('anchor'), 'top'),
                  overflow='no-wrap' if bpr.get('wrap') == 'none' else 'word-wrap')
        if first_colour and first_colour != '#000000': el['color'] = first_colour
        if italic: el['fontStyle'] = 'italic'
        if underline: el['underline'] = True
        if box['fontResourceId']: el['fontResourceId'] = box['fontResourceId']
        if box['letterSpacing']: el['letterSpacing'] = box['letterSpacing']
        # Styled pieces become runs; a box in one style has none.
        if any(style for _, style in runs):
            el['runs'] = [{'text': t, **style} for t, style in runs]
        if line_space:
            el['lineHeight'] = round(line_space[1] / sz_pt if line_space[0] == 'pts' else line_space[1] * 1.2, 3)
        return el

    def walk(tree, xf):
        for node in tree:
            tag = node.tag.split('}')[1]
            nv = node.find('.//' + P + 'cNvPr')
            name = nv.get('name') if nv is not None else tag
            if tag == 'grpSp':
                gx = node.find(f'{P}grpSpPr/{A}xfrm')
                if int(gx.get('rot') or 0) or flag(gx, 'flipH') or flag(gx, 'flipV'):
                    report.append(f'{name}: group rotation or flip ignored')
                walk(node, xf.child(gx))
                continue
            if tag not in ('sp', 'pic', 'cxnSp'):
                if tag not in ('nvGrpSpPr', 'grpSpPr'):
                    report.append(f'{name}: unsupported {tag} skipped')
                continue
            sppr = node.find(P + 'spPr')
            xfrm = sppr.find(A + 'xfrm')
            off, ext = xfrm.find(A + 'off'), xfrm.find(A + 'ext')
            px, py = xf.pt(int(off.get('x')), int(off.get('y')))
            x, y = px / EMU_PER_MM, py / EMU_PER_MM
            w, h = int(ext.get('cx')) * xf.sx / EMU_PER_MM, int(ext.get('cy')) * xf.sy / EMU_PER_MM
            rotation = int(xfrm.get('rot') or 0) / 60000
            flip_h, flip_v = flag(xfrm, 'flipH'), flag(xfrm, 'flipV')
            prst = sppr.find(A + 'prstGeom')
            prst = prst.get('prst') if prst is not None else None
            cust = sppr.find(A + 'custGeom')
            ln = sppr.find(A + 'ln')
            blipfill = node.find(P + 'blipFill') if tag == 'pic' else sppr.find(A + 'blipFill')
            if blipfill is not None:
                if cust is not None and not is_box_path(cust):
                    report.append(f'{name}: image clip shape dropped, image shown as its box (phase 5)')
                elif prst not in (None, 'rect'):
                    report.append(f'{name}: image clip {prst} dropped (phase 5)')
                el = image_from_blipfill(blipfill, name, x, y, w, h, rotation, flip_h, flip_v, 1.0)
                if el: elements.append(el)
            elif prst == 'line' or tag == 'cxnSp':
                sw = int(ln.get('w') or 12700) / EMU_PER_MM if ln is not None else 0.35
                stroke, alpha = color_of(ln)
                length = (w * w + h * h) ** 0.5
                angle = 0.0 if length == 0 else __import__('math').degrees(__import__('math').atan2(h, w))
                if flip_h != flip_v: angle = -angle
                cx, cy = x + w / 2, y + h / 2
                el = base(name, cx - length / 2, cy - sw / 2, length, sw, rotation + angle)
                el.update(type='line', strokeWidth=round(sw, 3), filled=False, strokeColor=stroke or '#000000',
                          strokeCap={'rnd': 'round', 'sq': 'square'}.get(ln.get('cap') if ln is not None else None,
                                                                         'butt'))
                if alpha < 0.999: el['opacity'] = round(alpha, 3)
                elements.append(el)
            else:
                fill, fill_alpha = color_of(sppr)
                has_line = ln is not None and ln.find(A + 'noFill') is None and ln.find(A + 'solidFill') is not None
                stroke, stroke_alpha = color_of(ln) if has_line else (None, 1.0)
                if sppr.find(A + 'gradFill') is not None:
                    report.append(f'{name}: gradient fill skipped')
                if fill or stroke:
                    sw = round(int(ln.get('w') or 12700) / EMU_PER_MM, 3) if stroke else 0
                    paint = {'filled': bool(fill), **({'fillColor': fill} if fill else {}),
                             **({'strokeColor': stroke} if stroke else {}), 'strokeWidth': sw}
                    el = base(name, x, y, w, h, rotation)
                    if cust is not None:
                        el.update(type='path', commands=path_commands(cust, flip_h, flip_v, report, name),
                                  fillRule='nonzero', **paint)
                    elif prst in ('rect', 'roundRect', 'ellipse', 'triangle'):
                        el.update(type={'ellipse': 'ellipse', 'triangle': 'triangle'}.get(prst, 'rectangle'), **paint)
                        if prst == 'roundRect':
                            el['cornerRadius'] = round(min(w, h) * 0.1667, 3)
                    else:
                        report.append(f'{name}: preset {prst} drawn as a rectangle')
                        el.update(type='rectangle', **paint)
                    opacity = fill_alpha if fill else stroke_alpha
                    if opacity < 0.999: el['opacity'] = round(opacity, 3)
                    elements.append(el)
                if node.find(P + 'txBody') is not None:
                    el = text_element(node, name, x, y, w, h, rotation, flip_h, flip_v)
                    if el: elements.append(el)

    # Background: a full-page rectangle or image under everything (page background: phase 3).
    bg = slide.find(f'{P}cSld/{P}bg')
    if bg is not None:
        bgpr = bg.find(P + 'bgPr')
        fill, alpha = color_of(bgpr)
        if fill and fill != '#FFFFFF':
            el = base('Background', 0, 0, W, H)
            el.update(type='rectangle', filled=True, fillColor=fill, strokeWidth=0, locked=True)
            elements.append(el)
        elif bgpr is not None and bgpr.find(A + 'blipFill') is not None:
            el = image_from_blipfill(bgpr.find(A + 'blipFill'), 'Background', 0, 0, W, H, 0, False, False, 1.0)
            if el:
                el['locked'] = True
                elements.append(el)
        elif bgpr is None:
            report.append('background from theme reference skipped')

    walk(slide.find(f'{P}cSld/{P}spTree'), Xf())
    for i, el in enumerate(elements):
        el['zIndex'] = i

    used_fonts = {el.get('fontResourceId') for el in elements} | {
        run.get('fontResourceId') for el in elements for run in el.get('runs', [])}
    fonts = [f for f in all_fonts if f['id'] in used_fonts]
    now = datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z')
    title = stem if len(slide_parts) == 1 else f'{stem} - page {page}'
    doc = {
        'version': 4, 'id': str(uuid.uuid4()), 'title': title,
        'media': {'width': W, 'height': H, 'unit': 'mm', 'dpi': 300,
                  'orientation': 'portrait' if H >= W else 'landscape',
                  'printableBounds': {'x': 0, 'y': 0, 'width': W, 'height': H},
                  'safeArea': {'x': 0, 'y': 0, 'width': W, 'height': H},
                  'shape': 'rectangle', 'showCutLine': False},
        'coordinateSystem': {'origin': 'top-left', 'x': 'right', 'y': 'down', 'rounding': 'half-away-from-zero',
                             'precision': 1000},
        'elements': elements, 'resources': resources, 'fonts': fonts,
        'createdAt': now, 'modifiedAt': now,
    }
    safe = re.sub(r'[^\w .,()#\'-]+', '_', title)
    path = os.path.join(out_dir, safe + '.model.json')
    with open(path, 'w') as f:
        json.dump(doc, f)
    kinds = {}
    for el in elements: kinds[el['type']] = kinds.get(el['type'], 0) + 1
    print(f'{safe}: {W} x {H} mm, {kinds}')
    counts = {}
    for line in report:
        key = re.sub(r'^[^:]*: ', '', line)
        counts[key] = counts.get(key, 0) + 1
    for key, n in sorted(counts.items(), key=lambda kv: -kv[1]):
        print(f'  - {n} x {key}')


for page, part in enumerate(slide_parts, 1):
    convert_slide(part, page)
