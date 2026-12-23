// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DmsRevisionList } from '../components/DmsRevisionList';
import type { DmsRevision } from '../lib/dms';

vi.mock('../lib/avatar-versions', () => ({
  subscribeAvatars: () => () => {},
  avatarVersionSnapshot: () => undefined,
  requestAvatar: () => {},
}));

afterEach(cleanup);

const rev = (n: number, note: string): DmsRevision => ({
  rev: n,
  title: 'Hồ sơ',
  attributes: { ghi_chu: note },
  reason: n ? 'Bổ sung' : null,
  created_at: '2026-12-23T02:39:00Z',
  created_by: 'u1',
  created_by_name: 'Phan Văn A',
});

const view = (revisions: readonly DmsRevision[]) =>
  render(
    <DmsRevisionList
      revisions={revisions}
      headingOf={new Map([['ghi_chu', 'GHI CHÚ (nếu có)']])}
      formatTime={() => '09:39 23/12/2026'}
    />,
  );

describe('DmsRevisionList', () => {
  it('hiện người sửa, lý do và giá trị trước, sau của trường đã đổi', () => {
    view([rev(0, ''), rev(1, 'Đã bổ sung')]);
    expect(screen.getByRole('heading', { name: 'So sánh phiên bản v1 → v2' })).toBeTruthy();
    expect(screen.getByText('Phan Văn A')).toBeTruthy();
    expect(screen.getByText('GHI CHÚ')).toBeTruthy();
    expect(screen.getByText('Trước (v1)').nextElementSibling?.textContent).toBe('—');
    expect(screen.getByText('Sau (v2)').nextElementSibling?.textContent).toBe('Đã bổ sung');
  });

  it('chưa sửa lần nào thì nói rõ', () => {
    view([rev(0, '')]);
    expect(screen.getByText('Hồ sơ chưa có bản sửa nào.')).toBeTruthy();
  });
});
