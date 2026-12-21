// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Studio document v6 types: generated, do not edit. Run `npm run generate:model-types`.
 *
 * Schema: https://makersbrain.com/schemas/studio-v6.schema.json
 * From: mb-printer-sdk ab2ed84a654b52af07e18a07b958ecb52eb68ae7:schema/studio-v6.schema.json (the commit in .github/sdk-ref)
 * Generator: scripts/generate-model-types.mjs with json-schema-to-typescript 15.0.4
 *
 * The types carry the shape the schema describes, not every rule of it. The rules JSON Schema expresses
 * but TypeScript cannot (string patterns and formats, numeric ranges and integers, lengths and item limits,
 * unique items, the extension key pattern, the output profile's if/then rules) and the document rules of
 * E1-05 are checked by validation, not by the compiler. A value of these types is not a valid document
 * until it has been validated.
 */

export type Id = string;
export type UmPositive = number;
export type UmNonNegative = number;
export type Um = number;
export type Paint =
  | {
      type: 'solid';
      color: ColorRef;
    }
  | {
      type: 'linear' | 'radial';
      /**
       * Linear gradients only.
       */
      angle?: Millidegrees;
      /**
       * @minItems 2
       * @maxItems 32
       */
      stops: [
        {
          offset: Permille;
          /**
           * Transparency comes from the colour's alpha.
           */
          color: ColorRef;
        },
        {
          offset: Permille;
          /**
           * Transparency comes from the colour's alpha.
           */
          color: ColorRef;
        },
        ...{
          offset: Permille;
          /**
           * Transparency comes from the colour's alpha.
           */
          color: ColorRef;
        }[],
      ];
    }
  | {
      type: 'pattern';
      pattern: 'dots' | 'diagonal' | 'grid';
      foreground: ColorRef;
      background: ColorRef;
      /**
       * Permille of the default pattern size.
       */
      scale?: number;
    };
/**
 * A literal sRGB colour, with optional alpha, or a reference to a document swatch.
 */
export type ColorRef =
  | HexAlpha
  | {
      swatch: Id;
    };
/**
 * sRGB colour as #RRGGBB, or #RRGGBBAA with straight alpha (decision W4).
 */
export type HexAlpha = string;
export type Millidegrees = number;
export type Permille = number;
/**
 * Opaque sRGB colour as #RRGGBB.
 */
export type Hex = string;
export type Element =
  TextFrame | Image | Svg | Line | Rectangle | Ellipse | Triangle | Polygon | Star | Path | Barcode | Qr | Group;
export type TextFrame = Common & {
  type: 'text';
  story: Id;
  overflow: 'no-wrap' | 'word-wrap' | 'clip' | 'shrink-to-fit' | 'auto-height';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  inset?: UmNonNegative;
  /**
   * Sets the text along a path element of the same page.
   */
  path?: {
    element: Id;
    offset?: Permille;
  };
};
export type Image = Common & {
  type: 'image';
  resource: Sha256;
  fit?: 'contain' | 'cover' | 'stretch';
  /**
   * Visible part of the source image, in permille of the source image's width and height, whatever its size in pixels: x 250 starts a quarter of the way across. The editor's crop fractions times 1,000.
   */
  crop?: {
    x: Permille;
    y: Permille;
    width: number;
    height: number;
  };
  /**
   * Used only when a monochrome output prepares its pages (raster::prepare in mb-printer-core). For this image, dither and threshold take precedence over the profile's raster setting; left out, the profile's value applies.
   */
  rasterHint?: {
    dither?: Dither;
    threshold?: DitherThreshold;
    invert?: boolean;
  };
};
export type Sha256 = string;
/**
 * How a monochrome output turns grey levels into dots, as in raster::prepare of mb-printer-core. threshold uses the threshold value; bayer is ordered dithering.
 */
export type Dither = 'auto' | 'threshold' | 'bayer' | 'floyd-steinberg' | 'atkinson';
/**
 * Grey level from 0 to 255 used by the threshold algorithm.
 */
export type DitherThreshold = number;
export type Svg = Common & {
  type: 'svg';
  resource: Sha256;
};
export type Line = Common & {
  type: 'line';
  stroke: Stroke;
};
export type Rectangle = Common &
  ShapePaint & {
    type: 'rectangle';
    cornerRadius?: UmNonNegative;
  };
export type Ellipse = Common &
  ShapePaint & {
    type: 'ellipse';
  };
export type Triangle = Common &
  ShapePaint & {
    type: 'triangle';
  };
export type Polygon = Common &
  ShapePaint &
  Randomness & {
    type: 'polygon';
    sides: number;
    rounded?: Permille;
  };
export type Star = Common &
  ShapePaint &
  Randomness & {
    type: 'star';
    points: number;
    innerRadius?: Permille;
    rounded?: Permille;
  };
export type Path = Common &
  ShapePaint & {
    type: 'path';
    /**
     * @minItems 1
     * @maxItems 100000
     */
    commands: [PathCommand, ...PathCommand[]];
    fillRule?: 'nonzero' | 'evenodd';
    /**
     * Present when the path was made by converting text to outlines.
     */
    outlinedText?: {
      text: string;
      font?: Id;
    };
    generator?: PathGenerator;
  };
/**
 * Coordinates are fractions of the element's box (0 to 1, values outside are allowed until the box is rebased), as in today's editor.
 */
export type PathCommand =
  | {
      kind: 'M' | 'L';
      /**
       * @minItems 2
       * @maxItems 2
       */
      values: [number, number];
    }
  | {
      kind: 'C';
      /**
       * @minItems 6
       * @maxItems 6
       */
      values: [number, number, number, number, number, number];
    }
  | {
      kind: 'Q';
      /**
       * @minItems 4
       * @maxItems 4
       */
      values: [number, number, number, number];
    }
  | {
      kind: 'Z';
      /**
       * @maxItems 0
       */
      values?: [];
    };
/**
 * Parameters that regenerate the path, as integers in the units below: the editor's values are rounded half away from zero. Removing the generator keeps the commands as a plain path.
 */
export type PathGenerator =
  | {
      kind: 'spiral';
      /**
       * Thousandths of a turn.
       */
      turns: number;
      /**
       * Thousandths.
       */
      divergence: number;
      innerRadius: Permille;
      reverse: boolean;
    }
  | {
      kind: 'box3d';
      perspective: 'one-point' | 'two-point';
      /**
       * Vanishing points in thousandths of the element box from its top-left corner, as the editor stores them. A point may lie outside the box, from -1000 to 2000 on each axis.
       *
       * @minItems 1
       * @maxItems 2
       */
      vanishing:
        | [
            {
              x: BoxThousandths;
              y: BoxThousandths;
            },
          ]
        | [
            {
              x: BoxThousandths;
              y: BoxThousandths;
            },
            {
              x: BoxThousandths;
              y: BoxThousandths;
            },
          ];
      /**
       * The editor's depth times 1,000: from 50 to 2000, 1000 by default.
       */
      depth: number;
      /**
       * @maxItems 6
       */
      faceFills?:
        | []
        | [ColorRef]
        | [ColorRef, ColorRef]
        | [ColorRef, ColorRef, ColorRef]
        | [ColorRef, ColorRef, ColorRef, ColorRef]
        | [ColorRef, ColorRef, ColorRef, ColorRef, ColorRef]
        | [ColorRef, ColorRef, ColorRef, ColorRef, ColorRef, ColorRef];
    }
  | {
      kind: 'dipPen';
      width: UmPositive;
      /**
       * The editor's percentage times 10: from 0 to 1000, 100 by default.
       */
      thinning: Permille;
      angle: Millidegrees;
      /**
       * The editor's mass times 1,000, with no 1,000 cap: from 200 to 10000, 2000 by default.
       */
      mass: number;
      /**
       * Millidegrees, from -180 to 180 degrees as in the editor: -90000 by default.
       */
      fixation: number;
      pressureSensitive?: boolean;
      minWidth?: UmNonNegative;
      maxWidth?: UmPositive;
    };
/**
 * Thousandths of an element's box, which may lie outside it.
 */
export type BoxThousandths = number;
export type Barcode = Common & {
  type: 'barcode';
  /**
   * May contain {{field}} expressions.
   */
  data: string;
  symbology: 'code128' | 'ean13' | 'upc-a' | 'code39';
  humanReadable?: boolean;
  color?: ColorRef;
};
export type Qr = Common & {
  type: 'qr-code';
  /**
   * May contain {{field}} expressions.
   */
  data: string;
  errorCorrection: 'L' | 'M' | 'Q' | 'H';
  quietZone?: number;
  fitToBox?: boolean;
  color?: ColorRef;
};
export type Group = Common & {
  type: 'group';
  /**
   * @minItems 1
   */
  children: [Id, ...Id[]];
};

export interface StudioDocument {
  format: 'makersbrain.studio';
  version: 6;
  id: Id;
  title: string;
  createdAt: string;
  modifiedAt: string;
  /**
   * How lengths are shown to the user. Stored values are always micrometres.
   */
  display?: {
    unit?: 'mm' | 'cm' | 'in' | 'pt' | 'px';
    pxPerInch?: number;
  };
  /**
   * @minItems 1
   * @maxItems 200
   */
  pages: [Page, ...Page[]];
  stories?: Story[];
  resources?: Resource[];
  fonts?: Font[];
  swatches?: Swatch[];
  /**
   * At least one (decision W10). Home creates a pdf profile for a blank design and a thermal profile for a label.
   *
   * @minItems 1
   */
  outputs: [OutputProfile, ...OutputProfile[]];
  /**
   * Profile used when the user prints or exports without choosing. Absent: the first profile.
   */
  defaultOutput?: Id;
  data?: Data;
  /**
   * Data other programs keep in the document, at document level only (decision W14). Studio writes no extension: its own data are ordinary fields, so the makersbrain namespace is reserved.
   */
  extensions?: Record<string, unknown>;
}
export interface Page {
  id: Id;
  name?: string;
  size: Size;
  /**
   * Cut shape of the finished piece. Absent: a plain rectangle.
   */
  trim?: {
    shape?: 'rectangle' | 'round';
    cornerRadius?: UmNonNegative;
  };
  bleed?: UmNonNegative;
  safeArea?: Bounds;
  /**
   * Printed under every element. Absent: nothing is printed.
   */
  background?: Paint;
  /**
   * Colour of the stock, shown on the canvas and never printed. Absent: white.
   */
  paperColor?: Hex;
  zones?: Zone[];
  /**
   * Guides the user placed on this page (decision W12). Shown on the canvas and never printed. Snapping guides stay view state.
   */
  guides?: {
    axis: 'x' | 'y';
    position: Um;
  }[];
  /**
   * Every element of the page, groups and their children included. Array order is paint order, bottom first.
   *
   * @maxItems 10000
   */
  elements: Element[];
}
export interface Size {
  width: UmPositive;
  height: UmPositive;
}
export interface Bounds {
  x: Um;
  y: Um;
  width: UmPositive;
  height: UmPositive;
}
export interface Zone {
  id: Id;
  name?: string;
  bounds: Bounds;
  cloneOf?: Id;
}
export interface Common {
  id: Id;
  name?: string;
  transform: Transform;
  /**
   * The element's own value. A hidden group hides its children, whatever their own value.
   */
  visible?: boolean;
  /**
   * The element's own value. A locked group locks its children, whatever their own value.
   */
  locked?: boolean;
  /**
   * The element's own opacity. Opacities multiply down the chain of enclosing groups.
   */
  opacity?: Permille;
  /**
   * Only the kinds that have behaviour today (decision W8).
   */
  constraints?: {
    /**
     * Resizing keeps the width-to-height ratio.
     */
    preserveAspect?: boolean;
    /**
     * A zone of the same page. The transform is relative to the zone's origin. An element without its own zone takes the zone of its nearest enclosing group that has one, and its transform is then relative to that zone.
     */
    zone?: Id;
  };
}
export interface Transform {
  x: Um;
  y: Um;
  width: UmPositive;
  height: UmPositive;
  rotation?: Millidegrees;
}
export interface Stroke {
  paint: Paint;
  width: UmNonNegative;
  dash?: 'solid' | 'dashed' | 'dotted';
  cap?: 'butt' | 'round' | 'square';
  join?: 'miter' | 'round' | 'bevel';
}
export interface ShapePaint {
  /**
   * Absent: not filled.
   */
  fill?: Paint;
  /**
   * Absent: no outline.
   */
  stroke?: Stroke;
}
export interface Randomness {
  randomAmount?: Permille;
  randomSeed?: number;
}
export interface Story {
  id: Id;
  /**
   * Every story names its font, so the canvas and every output draw the same face (decision W7).
   */
  defaults: CharStyle & ParagraphStyle;
  /**
   * The whole story. A line feed separates paragraphs. May contain {{field}} expressions.
   */
  text: string;
  /**
   * Styled pieces whose texts join to exactly text. Each falls back to defaults for what it leaves out. Absent: the whole text uses defaults.
   *
   * @minItems 1
   */
  runs?: [
    {
      text: string;
    } & CharStyle,
    ...({
      text: string;
    } & CharStyle)[],
  ];
  /**
   * Settings of each paragraph, in order. Absent or shorter than the text: defaults apply.
   */
  paragraphs?: ParagraphStyle[];
  /**
   * Reserved for flow mode: the threaded frames that show this story, in reading order. Absent: one frame shows it.
   *
   * @minItems 2
   */
  frames?: [Id, Id, ...Id[]];
}
export interface CharStyle {
  /**
   * A document font. Absent: the story's default font.
   */
  font?: Id;
  size?: UmPositive;
  color?: ColorRef;
  italic?: boolean;
  underline?: boolean;
  letterSpacing?: Um;
}
export interface ParagraphStyle {
  align?: 'left' | 'center' | 'right' | 'justify';
  /**
   * Baseline-to-baseline distance in permille of the font size, with the font's ascent and descent centred in each line as in CSS. Left out of both the paragraph's settings and the story's defaults: the v4 layout, with lines one font size apart and the first baseline one font size below the top, which converted labels without lineHeightPermille keep. Studio writes lineHeight for new text, 1200 by default.
   */
  lineHeight?: number;
}
/**
 * Keyed by the SHA-256 of its bytes, with no other id (decision W6). The same bytes inserted twice are one entry, so the name and origin are those of the first insert. Each element keeps its own name.
 */
export interface Resource {
  sha256: Sha256;
  name?: string;
  mediaType: string;
  byteLength: number;
  /**
   * Where an inserted asset came from. The key never names an account.
   */
  origin?: {
    key: string;
    source: 'browser' | 'drive' | 'library' | 'external' | 'team';
  };
  /**
   * Flat .mbs.json files only. In a .mbs package the bytes are in resources/<sha256>.
   */
  dataBase64?: string;
}
export interface Font {
  id: Id;
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  /**
   * Decision W7. Every outline face, Studio's bundled fonts and DejaVu Sans included, is an embedded resource. builtin names a face the renderer has without any resource.
   */
  source:
    | {
        resource: Sha256;
      }
    | {
        /**
         * The SDK's 8x8 bitmap face (font8x8 in mb-printer-core). ASCII only. It is the face of v5 text whose fontResource is null, so converted thermal labels print byte-identical.
         */
        builtin: 'bitmap-8x8';
      };
}
export interface Swatch {
  id: Id;
  name: string;
  /**
   * sRGB value, used on screen and wherever no other value applies.
   */
  color: Hex;
  /**
   * Optional process value for CMYK outputs.
   *
   * @minItems 4
   * @maxItems 4
   */
  cmyk?: [Permille, Permille, Permille, Permille];
  /**
   * Optional CIE Lab value in hundredths (L from 0 to 10000).
   *
   * @minItems 3
   * @maxItems 3
   */
  lab?: [number, number, number];
  /**
   * Makes the swatch a spot channel. The name is written into PDF separations.
   */
  spot?: {
    name: string;
    book?: string;
    role?: 'ink' | 'cut' | 'white' | 'varnish' | 'foil' | 'score' | 'perforation' | 'engrave';
  };
}
/**
 * Where the design goes, as intent only (decision D4). The printer, route, pairing and tokens stay on the device.
 */
export interface OutputProfile {
  id: Id;
  name: string;
  kind: 'thermal' | 'label-sheet' | 'page-print' | 'pdf' | 'image' | 'cut';
  /**
   * Pages this profile outputs. Absent: every page.
   */
  pages?: Id[];
  colour: {
    space: 'mono' | 'grey' | 'srgb' | 'cmyk';
    /**
     * Name of a bundled output profile, for example FOGRA39. CMYK only.
     */
    icc?: string;
    /**
     * separate: keep spot channels (PDF separations, cutter layers). process: print them with their process colour. omit: leave them out.
     */
    spots?: 'separate' | 'process' | 'omit';
  };
  dpi?: number;
  /**
   * How a monochrome output (colour space mono) turns its pages into dots: the page default, which an image's rasterHint overrides for that image. Other colour spaces ignore it. Invert exists only per image.
   */
  raster?: {
    dither?: Dither;
    threshold?: DitherThreshold;
  };
  /**
   * Marks added to the output. A thermal output draws no marks, whatever is set here: a converted label keeps its v5 registration marks setting, which only SVG export ever drew.
   */
  marks?: {
    crop?: boolean;
    bleed?: boolean;
    registration?: 'none' | 'generic' | 'silhouette';
  };
  imposition?: {
    sheet:
      | {
          preset: string;
        }
      | SheetGrid
      | SheetExplicit;
    firstSlot?: number;
    fillOrder?: 'row-major' | 'column-major';
  };
  media?: {
    /**
     * A media preset id from mb-printer-core, checked when the job is prepared.
     */
    preset?: string;
    printableBounds?: Bounds;
    continuous?: Continuous;
  };
  /**
   * A printer model, never a device.
   */
  printer?: {
    model?: string;
    density?: number;
  };
}
export interface SheetGrid {
  kind: 'grid';
  paperWidth: UmPositive;
  paperHeight: UmPositive;
  rows: number;
  columns: number;
  labelWidth: UmPositive;
  labelHeight: UmPositive;
  marginLeft: UmNonNegative;
  marginTop: UmNonNegative;
  gapX: UmNonNegative;
  gapY: UmNonNegative;
}
export interface SheetExplicit {
  kind: 'explicit';
  paperWidth: UmPositive;
  paperHeight: UmPositive;
  /**
   * @minItems 1
   * @maxItems 1000
   */
  slots: [Bounds, ...Bounds[]];
}
export interface Continuous {
  lengthMode: 'fixed' | 'fit-content';
  fixedLength?: UmPositive;
  leadingMargin?: UmNonNegative;
  trailingMargin?: UmNonNegative;
  minLength?: UmPositive;
  maxLength?: UmPositive;
  batchLength?: 'per-record' | 'uniform-longest';
}
export interface Data {
  /**
   * @maxItems 512
   */
  fields: {
    key: string;
    label?: string;
  }[];
  /**
   * Computed columns, evaluated in order after the record's own fields.
   */
  derived?: {
    name: string;
    expression: string;
  }[];
  quantityField?: string;
  /**
   * Data rows saved with the design (decision W13). The app decides when rows are left out, for example for a template or before a shared save. The 1,000 limit applies to a job, not to the stored rows.
   */
  records?: {
    [k: string]: string;
  }[];
  previewRecord?: number;
}
