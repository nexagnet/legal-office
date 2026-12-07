// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataTable } from '../components/ui/data-table';

const LONG = 'Ghi nhận sự kiện, hành vi ông Nguyễn Văn A đập phá tài sản tại số 12 đường Lê Lợi';

function Sample() {
  return (
    <DataTable tableKey="cell-viewer">
      <table>
        <thead>
          <tr>
            <th>Mã</th>
            <th>Nội dung yêu cầu lập vi bằng</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">
              <a href="/h/1">VB-THV 001</a>
            </th>
            <td data-testid="long">
              <span className="dms-clamp">{LONG}</span>
              <span className="dms-clamp dms-sub">12 Lê Lợi, Hà Nội</span>
              <a href="/x">Mở hồ sơ</a>
            </td>
          </tr>
          <tr>
            <th scope="row">
              <a href="/h/2">VB-THV 002</a>
            </th>
            <td data-testid="short">Ngắn</td>
          </tr>
        </tbody>
      </table>
    </DataTable>
  );
}

/** jsdom không đo bố cục: giả lập phần tử bị cắt dòng (nội dung cao hơn khung) và ô overflow hidden. */
function cutSpans() {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('dms-clamp') && this.textContent === LONG ? 80 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(40);
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
    const s = real(el);
    return new Proxy(s, {
      get(t, p) {
        if (p === 'overflowX' || p === 'overflowY')
          return el.classList.contains('dms-clamp') ? 'hidden' : 'visible';
        const v = Reflect.get(t, p);
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
  });
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Xem đầy đủ ô bị cắt', () => {
  it('bấm ô bị cắt thì mở ngăn xem đủ nội dung, có tên cột, mã hồ sơ và nút Sao chép', async () => {
    cutSpans();
    render(<Sample />);
    fireEvent.click(screen.getByTestId('long').querySelector('.dms-clamp')!);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Nội dung yêu cầu lập vi bằng');
    expect(dialog.textContent).toContain('VB-THV 001');
    expect(dialog.textContent).toContain(LONG);
    expect(dialog.textContent).toContain('12 Lê Lợi, Hà Nội');
    expect(screen.getByRole('button', { name: /Sao chép/ })).toBeTruthy();
  });

  it('đóng được bằng nút Đóng và bằng Esc', async () => {
    cutSpans();
    render(<Sample />);
    fireEvent.click(screen.getByTestId('long').querySelector('.dms-clamp')!);
    await screen.findByRole('dialog');
    fireEvent.click(screen.getAllByRole('button', { name: 'Đóng' }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByTestId('long').querySelector('.dms-clamp')!);
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('ô ngắn không bị cắt thì không mở gì', () => {
    cutSpans();
    render(<Sample />);
    fireEvent.click(screen.getByTestId('short'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('bấm vào liên kết trong ô vẫn là bấm liên kết, không mở khung', () => {
    cutSpans();
    render(<Sample />);
    fireEvent.click(screen.getByText('Mở hồ sơ'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('rê chuột vào ô bị cắt thì gợi ý bấm để xem đầy đủ', () => {
    cutSpans();
    render(<Sample />);
    const cell = screen.getByTestId('long');
    fireEvent.mouseOver(cell.querySelector('.dms-clamp')!);
    expect(cell.getAttribute('data-more')).toBe('true');
    expect(cell.getAttribute('title')).toContain('Bấm để xem đầy đủ');
    const short = screen.getByTestId('short');
    fireEvent.mouseOver(short);
    expect(short.hasAttribute('data-more')).toBe(false);
  });
});
