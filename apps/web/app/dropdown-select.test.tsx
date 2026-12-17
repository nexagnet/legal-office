// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DropdownSelect } from '../components/ui/dropdown-select';

afterEach(cleanup);

const NAMES = ['An', 'Bình', 'Chi', 'Dũng', 'Đào', 'Giang', 'Hà'];

function Many({ onPick }: { readonly onPick?: (v: string) => void }) {
  return (
    <form>
      <label>
        Người
        <DropdownSelect name="who" defaultValue="" onChange={(e) => onPick?.(e.target.value)}>
          <option value="">— Chưa chọn —</option>
          {NAMES.map((n) => (
            <option key={n} value={n} data-hint={n === 'Bình' ? 'Chi nhánh Bắc' : undefined}>
              {n}
            </option>
          ))}
        </DropdownSelect>
      </label>
    </form>
  );
}

// Khi danh sách đang mở, nhãn "Người" cũng gắn cho danh sách (đúng ý): lấy ô theo tên.
const box = () => document.querySelector<HTMLSelectElement>('select[name=who]')!;
const open = () => fireEvent.mouseDown(box());
const list = () => within(screen.getByRole('listbox'));

describe('DropdownSelect', () => {
  it('bấm vào ô thì mở danh sách tự vẽ, không mở danh sách gốc', () => {
    render(<Many />);
    const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    act(() => {
      box().dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(true);
    expect(screen.getByRole('listbox')).toBeTruthy();
    expect(list().getAllByRole('option')).toHaveLength(NAMES.length + 1);
  });

  it('dòng phụ (data-hint) hiện ở dòng riêng dưới dòng chính', () => {
    render(<Many />);
    open();
    const row = list().getByRole('option', { name: /Bình/ });
    const lines = Array.from(row.querySelectorAll('span.block')).map((s) => s.textContent);
    expect(lines).toEqual(['Bình', 'Chi nhánh Bắc']);
  });

  it('chọn một dòng đổi giá trị <select> thật và phát change', () => {
    const onPick = vi.fn();
    render(<Many onPick={onPick} />);
    open();
    fireEvent.click(list().getByRole('option', { name: 'Chi' }));
    expect(box().value).toBe('Chi');
    expect(onPick).toHaveBeenCalledWith('Chi');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('nhiều dòng thì có ô gõ để lọc (bỏ dấu), chỉ lọc chứ không nhập giá trị tự do', () => {
    const onPick = vi.fn();
    render(<Many onPick={onPick} />);
    open();
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'dao' } });
    expect(
      list()
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Đào']);
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(within(screen.getByRole('listbox')).queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('Không có kết quả')).toBeTruthy();
    expect(onPick).not.toHaveBeenCalled();
    expect(box().value).toBe('');
  });

  it('bàn phím: mũi tên + Enter chọn, Esc đóng không đổi giá trị', () => {
    const onPick = vi.fn();
    render(<Many onPick={onPick} />);
    open();
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(box().value).toBe('An');
    expect(onPick).toHaveBeenCalledTimes(1);
    open();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(box().value).toBe('An');
  });

  it('phím Space/Enter trên ô đóng mở danh sách', () => {
    render(<Many />);
    fireEvent.keyDown(box(), { key: ' ' });
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('ít dòng thì không có ô lọc', () => {
    render(
      <DropdownSelect aria-label="Loại" defaultValue="a">
        <option value="a">Một</option>
        <option value="b">Hai</option>
      </DropdownSelect>,
    );
    fireEvent.mouseDown(screen.getByLabelText('Loại'));
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(list().getAllByRole('option')).toHaveLength(2);
  });

  it('ô có value điều khiển từ ngoài vẫn chọn được', () => {
    function Controlled() {
      const [v, setV] = useState('a');
      return (
        <>
          <DropdownSelect aria-label="Loại" value={v} onChange={(e) => setV(e.target.value)}>
            <option value="a">Một</option>
            <option value="b">Hai</option>
          </DropdownSelect>
          <output>{v}</output>
        </>
      );
    }
    render(<Controlled />);
    fireEvent.mouseDown(screen.getByLabelText('Loại'));
    fireEvent.click(list().getByRole('option', { name: 'Hai' }));
    expect(screen.getByRole('status').textContent).toBe('b');
    expect((screen.getByLabelText('Loại') as HTMLSelectElement).value).toBe('b');
  });

  it('ô bị khóa không mở danh sách', () => {
    render(
      <DropdownSelect aria-label="Loại" disabled>
        <option value="a">Một</option>
      </DropdownSelect>,
    );
    fireEvent.mouseDown(screen.getByLabelText('Loại'));
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('bấm ra ngoài thì đóng', () => {
    render(<Many />);
    open();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('nhãn của danh sách chỉ lấy chữ của <label>, không lẫn chữ các dòng', () => {
    render(<Many />);
    open();
    expect(screen.getByRole('listbox').getAttribute('aria-label')).toBe('Người');
    expect(screen.getByRole('searchbox').getAttribute('aria-label')).toBe('Lọc: Người');
  });
});
