// SPDX-License-Identifier: AGPL-3.0-or-later
// The coverage check of E1-11: every field of mb-label-v5.schema.json (read at the pinned SDK commit) and
// of the editor state (`EditorMetadata`, read from its TypeScript declaration) must appear in at least one
// corpus file. Both are turned into the same tree of shapes, and each corpus file is walked against it.
//
// What "appears" means, for every path in the tree (`elements[text].runs[].fontResource`, with element kinds
// in brackets, `[]` for array items and `{}` for the values of a map):
// - the path holds a value in some file;
// - every value of an enum or a union of literals is used at that path, apart from the exemptions below;
// - where the path allows values of more than one JSON type (`string` or `null`, `number` or `string`),
//   each of those types is used;
// - a boolean is both `true` and `false` somewhere.
// Values the editor never writes are exempted in build.ts, each with its reason.
// Element kinds are walked separately, so a field shared by all kinds (`opacityPermille`, `groupId`) must
// appear on each kind. Items of the checklist that no type can express (a name longer than 256 characters,
// two resources with the same bytes) are checked by the predicates in `checklist`.
import ts from 'typescript';
import { fileURLToPath } from 'node:url';

export interface Shape {
  /** JSON types the value may take: object, array, string, number, boolean, null, or any. */
  kinds: Set<string>;
  /** Every value of an enum or literal union; empty when the value is free. */
  literals: Set<string>;
  props: Map<string, Shape>;
  items?: Shape;
  index?: Shape;
  /** Element kinds by their `type` value, for an array of elements. */
  variants?: Map<string, Shape>;
}
const empty = (): Shape => ({ kinds: new Set(), literals: new Set(), props: new Map() });
function merge(into: Shape, from: Shape): Shape {
  from.kinds.forEach((kind) => into.kinds.add(kind));
  from.literals.forEach((literal) => into.literals.add(literal));
  for (const [key, value] of from.props)
    into.props.set(key, into.props.has(key) ? merge(into.props.get(key)!, value) : value);
  if (from.items) into.items = into.items ? merge(into.items, from.items) : from.items;
  if (from.index) into.index = into.index ? merge(into.index, from.index) : from.index;
  if (from.variants) {
    into.variants ??= new Map();
    for (const [key, value] of from.variants)
      into.variants.set(key, into.variants.has(key) ? merge(into.variants.get(key)!, value) : value);
  }
  return into;
}

type Json = Record<string, unknown>;
/** The schema as a shape tree: `$ref` followed, `allOf` merged, an element `oneOf` split by its `type` const. */
export function schemaShape(schema: Json): Shape {
  const deref = (node: Json): Json => {
    if (typeof node.$ref !== 'string') return node;
    const target = node.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce<unknown>((at, key) => (at as Json)?.[key], schema) as Json;
    return deref({ ...target, ...Object.fromEntries(Object.entries(node).filter(([key]) => key !== '$ref')) });
  };
  const constOfType = (node: Json): string | undefined => {
    const resolved = deref(node);
    for (const part of [resolved, ...((resolved.allOf as Json[]) ?? []).map(deref)]) {
      const type = (part.properties as Json | undefined)?.type as Json | undefined;
      if (type && 'const' in type) return String(type.const);
    }
    return undefined;
  };
  const walk = (raw: Json): Shape => {
    const node = deref(raw);
    const shape = empty();
    for (const part of (node.allOf as Json[]) ?? []) merge(shape, walk(part));
    for (const key of ['oneOf', 'anyOf'] as const) {
      const branches = node[key] as Json[] | undefined;
      if (!branches) continue;
      const tags = branches.map(constOfType);
      if (tags.every((tag) => tag !== undefined)) {
        shape.kinds.add('object');
        shape.variants = new Map(branches.map((branch, index) => [tags[index]!, walk(branch)]));
      } else for (const branch of branches) merge(shape, walk(branch));
    }
    const types = node.type === undefined ? [] : Array.isArray(node.type) ? node.type : [node.type];
    for (const type of types as string[]) shape.kinds.add(type === 'integer' ? 'number' : type);
    if ('const' in node) {
      shape.literals.add(String(node.const));
      shape.kinds.add(typeof node.const);
    }
    if (Array.isArray(node.enum))
      for (const value of node.enum) {
        shape.literals.add(String(value));
        shape.kinds.add(value === null ? 'null' : typeof value);
      }
    for (const [key, value] of Object.entries((node.properties as Json) ?? {})) {
      shape.kinds.add('object');
      shape.props.set(key, walk(value as Json));
    }
    if (node.items) shape.items = walk(node.items as Json);
    return shape;
  };
  return walk(schema);
}

/** The shape of an exported TypeScript type, read with the compiler from the file that declares it. */
export function typeShape(file: URL, name: string): Shape {
  const path = fileURLToPath(file);
  const program = ts.createProgram([path], {
    strict: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
    noEmit: true,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(path);
  if (!source) throw new Error(`Cannot read ${path}`);
  const symbol = checker.getExportsOfModule(checker.getSymbolAtLocation(source)!).find((item) => item.name === name);
  if (!symbol) throw new Error(`${path} exports no ${name}`);
  const walk = (type: ts.Type, depth: number): Shape => {
    if (depth > 16) throw new Error(`${name} nests deeper than the coverage walker expects`);
    const shape = empty();
    if (type.isUnion()) {
      for (const member of type.types) merge(shape, walk(member, depth));
      return shape;
    }
    const flags = type.flags;
    if (flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never)) return shape;
    if (flags & ts.TypeFlags.Null) shape.kinds.add('null');
    else if (flags & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) shape.kinds.add('boolean');
    else if (type.isStringLiteral()) {
      shape.kinds.add('string');
      shape.literals.add(type.value);
    } else if (type.isNumberLiteral()) {
      shape.kinds.add('number');
      shape.literals.add(String(type.value));
    } else if (flags & ts.TypeFlags.StringLike) shape.kinds.add('string');
    else if (flags & ts.TypeFlags.NumberLike) shape.kinds.add('number');
    else if (flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) shape.kinds.add('any');
    else if (checker.isTupleType(type) || checker.isArrayType(type)) {
      shape.kinds.add('array');
      const items = checker.getTypeArguments(type as ts.TypeReference);
      if (items.length) shape.items = items.map((item) => walk(item, depth + 1)).reduce(merge);
    } else if (flags & ts.TypeFlags.Object) {
      shape.kinds.add('object');
      const index = checker.getIndexInfoOfType(type, ts.IndexKind.String);
      if (index) shape.index = walk(index.type, depth + 1);
      for (const property of checker.getPropertiesOfType(type))
        shape.props.set(property.name, walk(checker.getTypeOfSymbol(property), depth + 1));
    } else throw new Error(`${name}: no coverage rule for the type ${checker.typeToString(type)}`);
    return shape;
  };
  return walk(checker.getDeclaredTypeOfSymbol(symbol), 0);
}

/** What the corpus holds at each path: the JSON types and the literal values seen there. */
export type Seen = Map<string, { kinds: Set<string>; literals: Set<string>; files: Set<string> }>;
const kindOf = (value: unknown) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

/** Records `value` against `shape` under `path`; returns paths the shape does not know, for the report. */
export function observe(shape: Shape, value: unknown, path: string, file: string, seen: Seen, unknown: Set<string>) {
  let entry = seen.get(path);
  if (!entry) seen.set(path, (entry = { kinds: new Set(), literals: new Set(), files: new Set() }));
  entry.kinds.add(kindOf(value));
  entry.files.add(file);
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
    entry.literals.add(String(value));
  if (Array.isArray(value) && shape.items) {
    const items = shape.items;
    for (const item of value) {
      const tag = items.variants && item && typeof item === 'object' ? String((item as Json).type) : undefined;
      const variant = tag !== undefined ? items.variants!.get(tag) : undefined;
      if (items.variants && !variant) unknown.add(`${path}[${tag}]`);
      else observe(variant ?? items, item, variant ? `${path}[${tag}]` : `${path}[]`, file, seen, unknown);
    }
  } else if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (shape.props.has(key)) observe(shape.props.get(key)!, item, `${path}.${key}`, file, seen, unknown);
      else if (shape.index) observe(shape.index, item, `${path}{}`, file, seen, unknown);
      else if (!shape.kinds.has('any') && shape.props.size) unknown.add(`${path}.${key}`);
    }
  }
}

/** A path, literal or type the tree requires that the corpus never shows. */
export interface Gap {
  path: string;
  missing: string;
}
/** Every requirement of `shape` the corpus misses, apart from the exempted `path=value` literals. */
export function gaps(shape: Shape, path: string, seen: Seen, exempt: Map<string, string>): Gap[] {
  const result: Gap[] = [];
  const entry = seen.get(path);
  if (!entry) return [{ path, missing: 'the field' }];
  for (const literal of shape.literals)
    if (!entry.literals.has(literal) && !exempt.has(`${path}=${literal}`))
      result.push({ path, missing: `the value ${JSON.stringify(literal)}` });
  if (shape.kinds.has('boolean'))
    for (const literal of ['true', 'false'])
      if (!entry.literals.has(literal) && !exempt.has(`${path}=${literal}`))
        result.push({ path, missing: `the value ${literal}` });
  const kinds = [...shape.kinds].filter((kind) => kind !== 'any');
  if (kinds.length > 1)
    for (const kind of kinds) if (!entry.kinds.has(kind)) result.push({ path, missing: `a ${kind} value` });
  for (const [key, child] of shape.props) result.push(...gaps(child, `${path}.${key}`, seen, exempt));
  if (shape.items) {
    if (shape.items.variants)
      for (const [tag, variant] of shape.items.variants) result.push(...gaps(variant, `${path}[${tag}]`, seen, exempt));
    else result.push(...gaps(shape.items, `${path}[]`, seen, exempt));
  }
  if (shape.index) result.push(...gaps(shape.index, `${path}{}`, seen, exempt));
  return result;
}

/**
 * The two editor extensions that are neither in the schema nor in `EditorMetadata`: written by
 * `sdkDocument` (engine/sdk-document.ts:356-360) and read by the SDK's `options_for_document` (render.rs:70).
 */
export const renderExtensionsShape = (): Shape => {
  const leaf = (kind: string, literals: string[] = []): Shape => ({
    ...empty(),
    kinds: new Set([kind]),
    literals: new Set(literals),
  });
  const object = (props: Record<string, Shape>): Shape => ({
    ...empty(),
    kinds: new Set(['object']),
    props: new Map(Object.entries(props)),
  });
  return object({
    'makersbrain.render:dither': object({
      algorithm: leaf('string', ['auto', 'threshold', 'bayer', 'floyd-steinberg', 'atkinson']),
      threshold: leaf('number'),
    }),
    'makersbrain.render:images': { ...empty(), kinds: new Set(['object']), index: object({ invert: leaf('boolean') }) },
  });
};
