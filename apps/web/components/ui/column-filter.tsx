'use client';

import * as Popover from '@radix-ui/react-popover';
import { Funnel } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from './button';
import { Input } from './field';

export interface ChoiceOption {
  readonly value: string;
  readonly label: string;
  readonly count?: number;
}

type Props = {
  /** Tiêu đề cột (nội dung của <th>). */
  readonly head: ReactNode;
  /** Tên cột cho trình đọc màn hình: "Lọc cột …". */
  readonly name: string;
  /** Có đang lọc không (phễu sáng). */
  readonly active: boolean;
  /** Bỏ lọc cột này (về mặc định của bảng). */
  readonly onClear: () => void;
} & (
  | {
      readonly kind: 'text';
      readonly value: string;
      readonly onChange: (v: string) => void;
    }
  | {
      readonly kind: 'choice';
      readonly options: readonly ChoiceOption[];
      readonly value: readonly string[];
      readonly onChange: (v: string[]) => void;
    }
);

/**
 * Phễu lọc trên tiêu đề cột của bảng lọc ở trình duyệt (không qua URL): "chữ chứa" hoặc "chọn nhiều giá trị".
 * Lọc áp dụng ngay khi gõ/chọn; "Bỏ lọc cột" đưa cột về mặc định của bảng.
 */
export function ColumnFilter(props: Props) {
  const [open, setOpen] = useState(false);
  const { head, name, active, onClear } = props;
  return (
    <span className="group/h relative inline-block max-w-full pr-3">
      {head}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger
          aria-label={`Lọc cột ${name}`}
          data-active={active ? 'true' : undefined}
          className={
            active
              ? 'absolute -top-2 -right-2 grid size-5 place-items-center rounded-full bg-surface text-accent shadow-sm outline-none ring-1 ring-line focus-visible:ring-2 focus-visible:ring-accent'
              : 'absolute -top-2 -right-2 grid size-5 place-items-center rounded-full bg-surface text-muted opacity-0 shadow-sm outline-none ring-1 ring-line group-hover/h:opacity-100 hover:text-accent focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent data-[state=open]:opacity-100'
          }
        >
          <Funnel size={11} aria-hidden="true" fill={active ? 'currentColor' : 'none'} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={6}
            className="z-50 grid w-64 gap-3 rounded-xl border border-line bg-surface p-3 text-left font-normal shadow-xl"
          >
            <span className="text-[13px] font-semibold">{name}</span>
            {props.kind === 'text' ? (
              <Input
                value={props.value}
                onChange={(e) => props.onChange(e.target.value)}
                placeholder="Chứa chữ…"
                aria-label={`${name} chứa`}
              />
            ) : (
              <ul className="m-0 grid max-h-56 list-none gap-0.5 overflow-auto p-0">
                {props.options.length === 0 ? (
                  <li className="text-xs text-muted">Không có giá trị.</li>
                ) : null}
                {props.options.map((o) => (
                  <li key={o.value}>
                    <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-accent-soft">
                      <input
                        type="checkbox"
                        checked={props.value.includes(o.value)}
                        onChange={(e) =>
                          props.onChange(
                            e.target.checked
                              ? [...props.value, o.value]
                              : props.value.filter((x) => x !== o.value),
                          )
                        }
                      />
                      <span className="min-w-0 flex-1 truncate" title={o.label}>
                        {o.label}
                      </span>
                      {o.count === undefined ? null : (
                        <span className="text-xs text-muted">{o.count}</span>
                      )}
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex justify-between gap-2">
              <Button type="button" variant="secondary" onClick={onClear}>
                Bỏ lọc cột
              </Button>
              <Button type="button" onClick={() => setOpen(false)}>
                Xong
              </Button>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </span>
  );
}
