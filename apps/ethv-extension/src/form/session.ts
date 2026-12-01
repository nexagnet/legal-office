import { FIELD_KEYS, type EthvFields } from '../lib/types';
import { compareObserved, type Comparison } from './compare';
import { fillControl, readControl, type FillDeps, type Observed } from './fill';
import { CONTROL_KEYS, type ControlKey } from './labels';
import { locateFields, missingKeys, type Located } from './locate';

export type FormState =
  /** Chưa nhận diện đủ form: không điền gì. */
  | { readonly kind: 'UNRECOGNIZED'; readonly missing: readonly ControlKey[] }
  /** Nhận diện đủ, chưa điền. */
  | { readonly kind: 'READY' }
  /** Điền xong và đọc lại khớp hoàn toàn. */
  | { readonly kind: 'FILLED_OK'; readonly cmp: Comparison }
  /** Đã điền nhưng có ô lệch (nhân viên sửa tay, hoặc điền không thành). */
  | {
      readonly kind: 'MISMATCH';
      readonly cmp: Comparison;
      readonly failed: Readonly<Partial<Record<ControlKey, string>>>;
    };

/** Phiên điền một phiếu trên một form: nhận diện, điền, đọc lại, và theo dõi lệch sau khi điền. */
export class FormSession {
  private located: Located;
  private failed: Partial<Record<ControlKey, string>> = {};
  private filled = false;

  constructor(
    private readonly doc: Document,
    private readonly fields: EthvFields,
    private readonly deps: FillDeps,
  ) {
    this.located = locateFields(doc);
  }

  recognize(): FormState {
    this.located = locateFields(this.doc);
    const missing = missingKeys(this.located);
    return missing.length > 0 ? { kind: 'UNRECOGNIZED', missing } : { kind: 'READY' };
  }

  /** Điền từng ô theo thứ tự; ô nào không điền được thì ghi lý do. Chỉ chạy khi nhận diện đủ ô. */
  async fill(): Promise<FormState> {
    const state = this.recognize();
    if (state.kind === 'UNRECOGNIZED') return state;
    this.failed = {};
    for (const key of CONTROL_KEYS) {
      const r = await fillControl(key, this.located[key]!, this.fields, this.deps);
      if (!r.ok) this.failed[key] = r.why;
    }
    this.filled = true;
    return this.check();
  }

  /** Đọc lại toàn bộ form (giá trị đang có thật trong ô, không phải giá trị đã định điền). */
  observe(): Observed {
    const out: Observed = {};
    for (const key of CONTROL_KEYS) {
      const el = this.located[key];
      if (el) Object.assign(out, readControl(key, el, this.fields));
    }
    for (const k of FIELD_KEYS) if (!(k in out)) out[k] = null;
    return out;
  }

  check(): FormState {
    if (!this.filled) return this.recognize();
    const cmp = compareObserved(this.fields, this.observe());
    return cmp.match ? { kind: 'FILLED_OK', cmp } : { kind: 'MISMATCH', cmp, failed: this.failed };
  }

  get isFilled(): boolean {
    return this.filled;
  }
}
