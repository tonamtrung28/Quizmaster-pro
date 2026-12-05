# QuizMaster Pro (Phiên bản Cloud & Lọc Trùng Thông Minh)

## Danh sách file trong gói
- `index.html`: Giao diện chính (Nhập đề, Lý thuyết, Phòng thi, Kết quả, Quản trị Admin, Khôi phục mật khẩu).
- `style.css`: Toàn bộ giao diện CSS.
- `parser.js`: Bộ tách câu hỏi chuẩn hóa cho NotebookLM & Word (`.docx`/`.txt`), tự động lọc câu trùng lặp, nhận diện chương và giải thích.
- `auth.js`: Hệ thống xác thực Firebase Cloud, phân quyền bảo mật, cấp mã OTP quên mật khẩu và xóa tài khoản.
- `app.js`: Logic phòng thi chia đều câu hỏi qua các chương (Round-robin + Fisher-Yates), chấm điểm và gia sư AI.
- `admin_cli.py`: Công cụ dòng lệnh Python chạy trên Termux để quản trị tối cao từ xa.

## Cập nhật v3: dữ liệu theo tài khoản trên Firestore
- Môn học, lịch sử làm bài, cài đặt thi và kho bộ đề được lưu theo `uid` trên Firestore (`users/{uid}/...`), nên đăng nhập ở máy khác vẫn thấy dữ liệu.
- Khóa Gemini chỉ lưu trên trình duyệt, không đưa lên cloud.
- Cần dán nội dung `firestore.rules` vào **Firebase Console → Firestore Database → Rules → Publish** để bảo vệ dữ liệu.

## Các bước kích hoạt nhanh
1. Mở `auth.js` và dán 6 dòng `FIREBASE_CONFIG` của bạn vào đầu file.
2. Đẩy 5 file web (`index.html`, `style.css`, `parser.js`, `auth.js`, `app.js`) lên GitHub Pages.
3. Đăng ký tài khoản của bạn trên web (mặc định là `student`).
4. Trên Termux, chép file `admin_cli.py` và file `key.json` (tải từ Firebase Service Accounts) vào cùng thư mục, chạy `python admin_cli.py` để cấp quyền `admin` cho UID của bạn.
