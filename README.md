# QuizMaster Pro - bản chạy gói miễn phí (Gemini qua Cloudflare Worker)

## Cấu trúc
- `index.html`, `style.css`, `parser.js`, `auth.js`, `app.js`, `api_keys.js`: web (đưa lên GitHub Pages).
- `firestore.rules`: quy tắc Firestore (dán vào Firebase Console).
- `worker/gemini-proxy.js`: Cloudflare Worker, giữ key Gemini và kiểm tra đăng nhập.
- `cf_admin.py`: quản trị Worker và key từ Termux (không cần pip).
- `admin_cli.py`: quản lý tài khoản (khóa, cấp quyền, xóa). Mục key đã tắt.

## Cài đặt
1. **Cloudflare:** tạo tài khoản miễn phí. Tạo API token (My Profile → API Tokens → mẫu "Edit Cloudflare Workers"). Lấy Account ID trong trang Workers.
2. **Termux:**
   ```
   pkg install python
   cd QuizMaster
   python cf_admin.py setup
   ```
   Nhập token, Account ID; các mục còn lại bấm Enter để giữ mặc định. Lệnh in ra địa chỉ proxy.
3. Mở `auth.js`, thay `PASTE_WORKER_URL_HERE` bằng địa chỉ proxy vừa in ra.
4. **Thêm key Gemini:** `python cf_admin.py keys add` (dán key, có thể nhiều key cách nhau dấu phẩy). Xem bằng `keys list`, xóa bằng `keys remove N`, ưu tiên bằng `keys promote N`.
5. **Model:** mặc định `gemini-3.8-flash`. Đổi bằng `python cf_admin.py model TEN`. Nếu báo model không tồn tại, kiểm tra tên trong Google AI Studio.
6. **Firestore rules:** Firebase Console → Firestore Database → Rules → dán nội dung `firestore.rules` → Publish.
7. Upload các file web lên GitHub Pages.
8. Kiểm tra: `python cf_admin.py status`.

## Quan trọng: đổi key cũ
Key Gemini đã từng nằm trong Firestore, và mọi tài khoản đã đăng ký có thể đã đọc được. Hãy:
- Tạo key mới trên Google AI Studio, xóa key cũ.
- Xóa document `system_secrets/gemini` trong Firestore Console.
- Dùng `cf_admin.py keys add` để thêm key mới.

## Hạn chế cần biết
- **Khóa tài khoản:** Worker không đọc được trạng thái khóa trong Firestore. Muốn chặn hẳn, vô hiệu hóa tài khoản trong Firebase Console → Authentication. Token đang dùng vẫn có hiệu lực tối đa 1 giờ.
- **Bài giao vẫn chấm trên trình duyệt**, nên học viên có thể gian lận điểm và xem đáp án. Muốn chấm trên server phải dùng Cloud Functions (cần gói Blaze).
- **Giới hạn lượt AI:** 200 lượt mỗi người mỗi ngày, đếm bằng KV nên không hoàn toàn chính xác khi nhiều yêu cầu gửi cùng lúc.
- **Đề chung** vẫn chứa đáp án, như thiết kế ban đầu.
