/** Logo chỉ hiện rất nhỏ (thanh bên, biểu tượng tab) nên thu về tối đa 256 px mỗi cạnh trước khi gửi: nhẹ hơn nhiều so với ảnh gốc. */
const MAX_SIDE = 256;
/** Ảnh đã nhỏ cả kích thước lẫn dung lượng thì giữ nguyên, khỏi nén lại. */
const KEEP_BYTES = 60 * 1024;

/**
 * Thu nhỏ logo (giữ tỉ lệ, giữ nền trong suốt) rồi trả về tệp để tải lên. Trình duyệt không đọc/vẽ được thì trả lại ảnh gốc
 * (máy chủ vẫn kiểm loại và dung lượng).
 */
export async function shrinkLogo(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const longest = Math.max(bitmap.width, bitmap.height);
      if (longest <= MAX_SIDE && file.size <= KEEP_BYTES) return file;
      const scale = Math.min(1, MAX_SIDE / longest);
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;
      ctx.drawImage(bitmap, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
      return blob && blob.size < file.size ? blob : file;
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}
