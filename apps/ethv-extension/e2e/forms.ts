/** Trang giả lập (dữ liệu giả). Không phải eTHV thật: chỉ để thử tiện ích trên máy. */

const SUBMIT_SCRIPT = `
<script>
  window.__submitted = 0;
  document.getElementById('f').addEventListener('submit', function (e) { e.preventDefault(); window.__submitted += 1; });
</script>`;

export const FORM_A = `<!doctype html><meta charset="utf-8"><title>Khai báo Vi bằng (giả lập A)</title>
<h1>Khai báo Vi bằng</h1>
<form id="f">
  <label for="so">Số vi bằng *</label><input id="so" type="text" />
  <label for="ngay">Ngày lập vi bằng *</label><input id="ngay" type="text" />
  <label for="thv">Thừa hành viên lập vi bằng *</label>
  <select id="thv">
    <option value="">Chọn thừa hành viên</option>
    <option value="1">Trần Thị Khác - OTHER-9</option>
    <option value="2">Nguyễn Văn Test - TEST-001</option>
  </select>
  <label for="nd">Thông tin sự kiện/hành vi yêu cầu lập vi bằng *</label><textarea id="nd" rows="6"></textarea>
  <button id="gui" type="submit">Gửi khai báo</button>
</form>${SUBMIT_SCRIPT}`;

/** Giao diện khác: nhãn là div, ô chọn Thừa hành viên có tìm kiếm và danh sách thả xuống. */
export const FORM_B = `<!doctype html><meta charset="utf-8"><title>Khai báo Vi bằng (giả lập B)</title>
<form id="f">
  <div><div>Số vi bằng</div><input id="so" /></div>
  <div><div>Ngày lập vi bằng</div><input id="ngay" /></div>
  <div><div>Thừa hành viên lập vi bằng</div><div role="combobox"><input id="search" autocomplete="off" /></div></div>
  <ul id="list" hidden></ul>
  <div><div>Thông tin sự kiện/hành vi yêu cầu lập vi bằng</div><textarea id="nd"></textarea></div>
  <button id="gui" type="submit">Gửi khai báo</button>
</form>
<script>
  var input = document.getElementById('search'), list = document.getElementById('list');
  input.addEventListener('input', function () {
    list.hidden = false;
    list.innerHTML = [['Nguyễn Văn Test', 'TEST-001'], ['Nguyễn Văn Test', 'TEST-0011'], ['Người Khác', 'OTHER-9']]
      .filter(function (r) { return r[1].indexOf(input.value) >= 0; })
      .map(function (r) { return '<li role="option">' + r[0] + ' - ' + r[1] + '</li>'; }).join('');
  });
  list.addEventListener('click', function (e) { var li = e.target.closest('li'); if (li) { input.value = li.textContent; list.hidden = true; } });
</script>${SUBMIT_SCRIPT}`;

/** eTHV "đổi giao diện": một nhãn đổi tên. Tiện ích phải từ chối điền. */
export const FORM_CHANGED = FORM_A.replace('Số vi bằng *', 'Mã văn bản *');

export const LEGAL_OFFICE_PAGE = `<!doctype html><meta charset="utf-8"><title>Legal Office (giả lập)</title>
<h1>Hồ sơ vi bằng (giả lập)</h1>
<script>
  window.__events = [];
  window.addEventListener('message', async function (ev) {
    var d = ev.data;
    if (ev.source !== window || !d || d.source !== 'legal-office-ethv-ext') return;
    window.__events.push(d.type);
    if (d.type === 'PUSH_RESULT') window.__pushResult = d;
    if (d.type === 'NEED_BEGIN') {
      var r = await fetch('/api/begin', { method: 'POST', body: JSON.stringify({ ticketId: d.ticketId, overdueAck: d.overdueAck }) }).then(function (x) { return x.json(); });
      window.postMessage(Object.assign({ source: 'legal-office-web', v: 1, type: 'BEGIN_RESULT', requestId: d.requestId }, r), location.origin);
    }
    if (d.type === 'NEED_RECONCILE') {
      var rc = await fetch('/api/reconcile', { method: 'POST', body: JSON.stringify({ items: d.items }) }).then(function (x) { return x.json(); });
      window.postMessage({ source: 'legal-office-web', v: 1, type: 'RECONCILE_RESULT', requestId: d.requestId, ok: true, result: rc }, location.origin);
    }
    if (d.type === 'NEED_COMPLETE') {
      var c = await fetch('/api/complete', { method: 'POST', body: JSON.stringify(d) }).then(function (x) { return x.json(); });
      window.postMessage(Object.assign({ source: 'legal-office-web', v: 1, type: 'COMPLETE_RESULT', requestId: d.requestId }, c), location.origin);
    }
  });
  window.pushTicket = async function (variant) {
    var t = await fetch('/api/ticket?variant=' + variant).then(function (x) { return x.json(); });
    window.postMessage({ source: 'legal-office-web', v: 1, type: 'PUSH', ticket: t.ticket, actorId: t.actorId }, location.origin);
  };
</script>`;

/** Màn sau khi gửi: bảng "Dữ liệu đã khai báo" (giả lập). */
export const RESULT_TABLE = `<!doctype html><meta charset="utf-8"><title>Dữ liệu đã khai báo (giả lập)</title>
<table>
  <thead><tr><th>Mã khai báo</th><th>Số vi bằng</th><th>Ngày lập vi bằng</th><th>Thừa hành viên lập vi bằng</th><th>Trạng thái</th></tr></thead>
  <tbody>
    <tr><td>KB-2026-0002</td><td>38/2026/VB-THV</td><td>01/11/2026</td><td>Người Khác - OTHER-9</td><td>Đã tiếp nhận</td></tr>
    <tr><td>KB-2026-0001</td><td>37/2026/VB-THV</td><td>31/10/2026</td><td>Nguyễn Văn Test - TEST-001</td><td>Chờ duyệt</td></tr>
  </tbody>
</table>`;
