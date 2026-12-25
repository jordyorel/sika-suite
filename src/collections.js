// Generic, schema-driven collections: validation + CRUD shared by every module.
// A module declares its collections with `fields`; the server validates input and the
// front-end builds the list / form screens from the same definitions (see /api/meta).
import { HttpError, decodeImage } from './http.js';

export const MAX_FILE_BYTES = 1.5 * 1024 * 1024;

/** Field helper: f(name, type, labelFr, labelEn, options) */
export function f(name, type, fr, en, extra = {}) {
  return { name, type, label: { fr, en }, ...extra };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Storage key of a module collection, e.g. restaurant + products -> restaurant_products. */
export const storageKey = (mod, coll) => `${mod}_${coll}`;

function fail(fields) {
  const keys = Object.keys(fields);
  throw new HttpError(400, 'validation', `Champs invalides / Invalid fields: ${keys.join(', ')}`, { fields });
}

/**
 * Validate and normalise a payload against field definitions.
 * `partial` skips required checks (used for PUT). Unknown keys are dropped.
 */
export function validate(def, input, { partial = false, store, companyId, moduleId } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'validation', 'Corps de requête invalide / Invalid body');
  }
  const out = {};
  const errors = {};
  for (const field of def.fields) {
    const has = Object.prototype.hasOwnProperty.call(input, field.name);
    if (!has) {
      if (!partial && field.required) errors[field.name] = 'required';
      continue;
    }
    const raw = input[field.name];
    const empty = raw === null || raw === undefined || raw === '';
    if (empty) {
      if (!partial && field.required) errors[field.name] = 'required';
      else out[field.name] = field.type === 'bool' ? false : null;
      continue;
    }
    switch (field.type) {
      case 'text':
      case 'textarea':
      case 'phone':
      case 'email': {
        const s = String(raw).trim().slice(0, field.type === 'textarea' ? 5000 : 300);
        if (field.type === 'email' && !EMAIL.test(s)) { errors[field.name] = 'email'; break; }
        if (field.required && !s) { errors[field.name] = 'required'; break; }
        out[field.name] = s;
        break;
      }
      case 'number': {
        const n = typeof raw === 'number' ? raw : Number(String(raw).replace(',', '.'));
        if (!Number.isFinite(n)) { errors[field.name] = 'number'; break; }
        const min = field.min ?? 0;
        if (n < min) { errors[field.name] = `min:${min}`; break; }
        out[field.name] = Math.round(n * 10000) / 10000;
        break;
      }
      case 'bool':
        out[field.name] = raw === true || raw === 'true' || raw === 1 || raw === '1';
        break;
      case 'select': {
        const values = field.options.map((o) => o.v);
        if (!values.includes(raw)) errors[field.name] = 'option';
        else out[field.name] = raw;
        break;
      }
      case 'multi': { // several of its options, in their order
        const values = field.options.map((o) => o.v);
        if (!Array.isArray(raw) || raw.some((x) => !values.includes(x))) errors[field.name] = 'option';
        else out[field.name] = values.filter((v) => raw.includes(v));
        break;
      }
      case 'date':
        if (!DATE.test(String(raw))) errors[field.name] = 'date';
        else out[field.name] = String(raw);
        break;
      case 'time':
        if (!TIME.test(String(raw))) errors[field.name] = 'time';
        else out[field.name] = String(raw);
        break;
      case 'ref': {
        const id = String(raw);
        if (store && field.ref) {
          const target = store.find(storageKey(moduleId, field.ref), companyId, id);
          if (!target) { errors[field.name] = 'reference'; break; }
        }
        out[field.name] = id;
        break;
      }
      case 'file': {
        if (typeof raw !== 'object' || typeof raw.data !== 'string' || !raw.data.startsWith('data:')) {
          errors[field.name] = 'file';
          break;
        }
        if (raw.data.length > MAX_FILE_BYTES * 1.4) { errors[field.name] = 'file_size'; break; }
        if (field.image && !decodeImage(raw.data)) { errors[field.name] = 'file'; break; }
        out[field.name] = {
          name: String(raw.name || 'document').slice(0, 200),
          type: String(raw.type || 'application/octet-stream').slice(0, 100),
          data: raw.data,
        };
        break;
      }
      default:
        break;
    }
  }
  if (Object.keys(errors).length) fail(errors);
  return out;
}

/** Sort records newest first. */
export const newestFirst = (a, b) => (b.createdAt || '').localeCompare(a.createdAt || '');

/** Public view of a record (strips heavy file payloads from lists). */
export function summarise(def, rec) {
  const copy = { ...rec };
  for (const field of def.fields) {
    if (field.type === 'file' && copy[field.name]) {
      copy[field.name] = { name: copy[field.name].name, type: copy[field.name].type, hasData: true };
    }
  }
  return copy;
}
