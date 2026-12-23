// The camelCase format migration: `@ugas/spec/format`.
export { camelKey, convertDocument, convertPath, documentType, FORMAT_TYPES, KINDS } from './convert.js';
export type { ConvertResult, FormatType, Typed } from './convert.js';
export { convertText } from './text.js';
export type { ConvertTextOptions, DocumentReport, TextResult } from './text.js';
export { convertSchemaText } from './schema.js';
export type { SchemaTextOptions, SchemaTextResult } from './schema.js';
export { bareVersion, compareVersions, convertMultiplyDocument, convertMultiplyText, multiplyFactorSince, plusOne, refuseFrom } from './factor.js';
export type { MultiplyDocumentReport, MultiplyDocumentResult, MultiplySite, MultiplyStatus, MultiplyTextOptions, MultiplyTextResult } from './factor.js';
