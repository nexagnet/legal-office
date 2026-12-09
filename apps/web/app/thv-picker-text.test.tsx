import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmsAttributesForm } from '../components/DmsAttributesForm';
import { DmsThvPicker } from '../components/DmsThvActions';
import { thvIdForText } from '../components/ThvCombobox';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const options = [
  { userId: 'u1', label: 'Lê Thu Hà' },
  { userId: 'u2', label: 'Trần Văn B' },
];

const columns = [
  { no: 5, heading: 'Địa chỉ', key: 'dia_chi' },
  { no: 6, heading: 'Thừa hành viên lập vi bằng (ghi rõ họ tên, số Thẻ)', key: 'thua_hanh_vien' },
  { no: 7, heading: 'Ghi chú', key: 'ghi_chu' },
];

function stubFetch() {
  const calls: { method: string; url: string; body: Record<string, unknown> }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    calls.push({
      method: String(init?.method),
      url: String(input),
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    });
    return { ok: true, json: async () => ({}) } as Response;
  });
  return calls;
}

function renderForm(over: { currentId?: string | null; text?: string } = {}) {
  return render(
    <DmsAttributesForm
      url="/api/dms/cases/c1/draft"
      columns={columns}
      current={{ ghi_chu: 'giữ', thua_hanh_vien: over.text ?? '' }}
      fixed={{ title: 'Hồ sơ A' }}
      legend="Nội dung vào sổ S-02"
      thv={{ caseId: 'c1', options, currentId: over.currentId ?? null, confirmed: null }}
    />,
  );
}

const box = () => screen.getByLabelText(/Cột 6: Thừa hành viên/) as HTMLInputElement;
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Lưu nháp' }));

describe('cột Thừa hành viên của sổ: MỘT ô vừa chọn gợi ý vừa gõ tùy ý', () => {
  it('nằm trong lưới cột đúng thứ tự, không có ô chọn riêng và không có nút Lưu riêng', () => {
    renderForm();
    expect(document.querySelector('select')).toBeNull();
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Lưu' })).toBeNull();
    const labels = Array.from(document.querySelectorAll('fieldset label')).map((l) =>
      (l.textContent ?? '').slice(0, 6),
    );
    expect(labels).toEqual(['Cột 5:', 'Cột 6:', 'Cột 7:']);
    expect(document.querySelectorAll('datalist#thv-c1 option')).toHaveLength(2);
  });

  it('chọn gợi ý thì ghi tên THV, sửa thêm số thẻ vẫn giữ THV; lưu cùng Lưu nháp', async () => {
    const calls = stubFetch();
    renderForm();
    fireEvent.change(box(), { target: { value: 'Lê Thu Hà' } });
    expect(screen.getByText('Chờ THV xác nhận')).toBeTruthy();
    fireEvent.change(box(), { target: { value: 'Lê Thu Hà, thẻ 123' } });
    save();
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0]).toMatchObject({
      method: 'PUT',
      url: '/api/dms/cases/c1/thv',
      body: { thvUserId: 'u1' },
    });
    expect(calls[1]).toMatchObject({ url: '/api/dms/cases/c1/draft' });
    expect(calls[1]!.body).toEqual({
      title: 'Hồ sơ A',
      attributes: { dia_chi: '', ghi_chu: 'giữ', thua_hanh_vien: 'Lê Thu Hà, thẻ 123' },
    });
  });

  it('gõ chữ khác tên THV nào thì chỉ ghi chữ vào sổ, bỏ ghi tên THV cũ', async () => {
    const calls = stubFetch();
    renderForm({ currentId: 'u1', text: 'Lê Thu Hà' });
    fireEvent.change(box(), { target: { value: 'THV ngoài văn phòng' } });
    save();
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0]!.body).toEqual({ thvUserId: null });
    expect(calls[1]!.body).toMatchObject({ attributes: { thua_hanh_vien: 'THV ngoài văn phòng' } });
  });

  it('không đụng đến ô này thì không gọi lại API ghi tên THV', async () => {
    const calls = stubFetch();
    renderForm({ currentId: 'u1', text: 'Lê Thu Hà' });
    save();
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]!.url).toBe('/api/dms/cases/c1/draft');
  });

  it('nhận THV theo chữ trong ô', () => {
    expect(thvIdForText('trần văn b', options, null)).toBe('u2');
    expect(thvIdForText('Lê Thu Hà, thẻ 1', options, 'u1')).toBe('u1');
    expect(thvIdForText('Lê Thu Hà, thẻ 1', options, null)).toBeNull();
    expect(thvIdForText('  ', options, 'u1')).toBeNull();
  });
});

describe('nghiệp vụ không có cột THV trong sổ', () => {
  it('chỉ còn ô chọn THV, không có ô chữ', () => {
    render(<DmsThvPicker caseId="c1" options={options} currentId={null} confirmed={null} />);
    expect(screen.getByRole('combobox')).toBeTruthy();
    expect(screen.queryByLabelText('Ghi vào sổ (họ tên, số thẻ)')).toBeNull();
  });
});
