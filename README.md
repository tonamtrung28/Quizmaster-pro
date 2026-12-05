# QuizMaster Pro (phiên bản Cloud, v5 - bản sửa bảo mật)

## Danh sách file
- `index.html`: giao diện chính (Nhập đề, Lý thuyết, Phòng thi, Kết quả, Bài được giao, Quản trị).
- `style.css`: giao diện.
- `parser.js`: tách câu hỏi từ NotebookLM / Word (.docx) / TXT.
- `auth.js`: xác thực Firebase, phân quyền, đồng bộ dữ liệu, bài giao, kho API Key (Admin).
- `app.js`: phòng thi, chấm điểm, gia sư AI.
- `api_keys.js`: để trống. Không đặt key thật ở đây.
- `firestore.rules`: quy tắc bảo mật Firestore.
- `functions/index.js`, `functions/package.json`: Cloud Functions (proxy Gemini, chấm bài giao trên máy chủ).
- `firebase.json`: cấu hình deploy rules và functions.
- `admin_cli.py`: công cụ quản trị dòng lệnh (Termux), cần `key.json` của service account.
- `.gitignore`: loại trừ key và file bí mật khỏi Git.

## Thay đổi bảo mật v5
1. **Khóa Gemini không còn lộ ra trình duyệt.** Học viên gọi AI qua Cloud Function `geminiGenerate`. Khóa nằm trong `system_secrets/gemini`, chỉ Admin đọc/ghi qua rules, Cloud Function đọc bằng quyền máy chủ. Mỗi người dùng có giới hạn 200 lượt AI mỗi ngày.
2. **Đáp án bài giao không gửi về học viên.** Đề giao (`content/deck`) không có đáp án và lời giải. Đáp án nằm ở `assignments/{id}/private/key` (chỉ Admin). Việc chấm điểm chạy trong Cloud Function:
   - Thi thật: chỉ trả điểm, số đúng/sai/bỏ qua, không trả đáp án.
   - Luyện tập: kiểm tra từng câu qua máy chủ và trả đáp án sau khi nộp.
3. **Điểm bài giao do máy chủ ghi.** `submissions` và `attempts` chỉ Cloud Function được ghi. Máy chủ kiểm tra:
   - Số câu và danh sách câu của lượt làm bài.
   - Lượt làm không được nộp hai lần.
   - Nộp trễ hạn (`late`) và quá giờ (`overtime`, có dung sai 2 phút).
4. **Rules chặt hơn:**
   - Người dùng không tự sửa được `role`, `status`, `deleted`.
   - Chỉ người tạo đề (hoặc Admin) sửa/xóa được đề chung của mình. Đề chung giờ có `authorUid`.
   - Tài khoản bị khóa không ghi được dữ liệu cá nhân.
5. **Chế độ cục bộ (không Firebase):** mật khẩu được băm PBKDF2 (SHA-256, 150.000 vòng) thay vì lưu thô. Mật khẩu tối thiểu 6 ký tự. Mã OTP được băm, tối đa 5 lần nhập sai, hết hạn sau 15 phút, không hiển thị lại trong bảng quản trị.
6. **admin_cli.py:** không xóa hồ sơ khi còn dữ liệu chưa xóa được (chỉ khóa tài khoản), không crash khi nhập sai, kiểm tra tên model.
7. **Lỗi khác đã sửa:** đề chung không lưu `authorUid` nên creator không xóa được đề của mình; bài giao từng bị lọc theo phạm vi câu của học viên; đảo đáp án không hoạt động với bài giao.

## Hướng dẫn cài đặt và deploy
1. **Nâng Firebase lên gói Blaze.** Cloud Functions bắt buộc có gói này và cần liên kết thẻ. Gói Blaze có hạn mức miễn phí; hãy theo dõi mức sử dụng trong Firebase Console.
2. Điền 6 dòng `FIREBASE_CONFIG` trong `auth.js` (apiKey của Firebase Web không phải bí mật, bảo mật nằm ở rules).
3. Cài Firebase CLI và đăng nhập:
   ```
   npm install -g firebase-tools
   firebase login
   firebase use <ID-project-của-bạn>
   ```
4. Cài thư viện cho functions và deploy:
   ```
   cd functions && npm install && cd ..
   firebase deploy --only firestore:rules,functions
   ```
   Lệnh trên deploy cả rules và functions. Bước này phải làm trước khi học viên dùng AI hoặc làm bài giao.
5. **Thu hồi và tạo lại mọi Gemini API Key đã dùng trước đây.** Các key cũ đã từng nằm trong kho đọc được với mọi tài khoản, nên xem như đã lộ. Trên Google AI Studio: tạo key mới, đặt quota và giới hạn HTTP referrer.
6. Đăng nhập web bằng tài khoản Admin, vào tab **🛡️ Quản trị → kho Gemini API Key** và thêm key mới.
7. Xóa `api_config.js` khỏi repo nếu có (file này đã bị loại bỏ). Đưa `key.json` ra khỏi thư mục repo.
8. Trên Termux, chạy `python admin_cli.py` để cấp quyền admin cho UID của bạn (cần `key.json` cùng thư mục).
9. Đẩy các file web lên GitHub Pages (`index.html`, `style.css`, `parser.js`, `auth.js`, `app.js`, `api_keys.js`). Không đẩy `key.json`.

Nếu đổi region của Cloud Functions khỏi `us-central1`, phải sửa đồng thời `OPTS.region` trong `functions/index.js` và `_fn()` trong `auth.js`.

## Hạn chế còn lại (cần biết)
- **Đề chung (`shared_decks`) chứa đáp án** và mọi tài khoản đang hoạt động đọc được. Đây là thiết kế có chủ ý để cả lớp làm chung. Nếu cần ẩn đáp án, phải áp dụng mô hình chấm trên máy chủ như bài giao.
- **Bài giao thi thật vẫn cho làm lại** và học viên có thể suy ra đáp án qua điểm số qua nhiều lần làm. Muốn chặn, cần thêm giới hạn số lần làm trong `startAssignmentAttempt`.
- **Chế độ cục bộ không có bảo mật thật:** dữ liệu nằm trên trình duyệt của người dùng.
- **Đề chung cũ chưa có `authorUid`.** Các đề đã đăng trước v5 chỉ Admin sửa/xóa được. Muốn người tạo đề quản lý lại đề cũ, Admin cần gán `authorUid` thủ công trong Firestore.
- **Chưa bật App Check.** Có thể bật thêm để chặn các client không phải từ trang web của bạn gọi Cloud Functions.
- Các file này chưa được chạy trên Firebase thật. Chỉ kiểm tra cú pháp và logic tĩnh. Hãy test đủ các luồng: đăng ký, đăng nhập, khóa tài khoản, giao bài (thi thật và luyện tập), nộp trễ, AI giải thích, xóa tài khoản.

## Ghi chú các phiên bản trước
- v3: dữ liệu theo tài khoản trên Firestore (`users/{uid}/...`).
- v4: giao bài cho người được chỉ định (`assignments`, `submissions`).
- v4.1: sửa bộ tách đáp án trong `parser.js`.
- v4.2: vá XSS trong lời giải AI, sửa parser, chống nộp bài hai lần, xóa tài khoản an toàn hơn.
