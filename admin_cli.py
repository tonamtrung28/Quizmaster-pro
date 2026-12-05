import json
import os
import re
import time
import jwt
import requests

KEY_FILE = "key.json"

if not os.path.exists(KEY_FILE):
    print(f"❌ Không tìm thấy file '{KEY_FILE}' trong thư mục hiện tại!")
    exit(1)

with open(KEY_FILE, "r", encoding="utf-8") as f:
    SA = json.load(f)

PROJECT_ID = SA["project_id"]
BASE_URL = f"https://firestore.googleapis.com/v1/projects/{PROJECT_ID}/databases/(default)/documents/users_registry"

_TOKEN_CACHE = {"token": None, "exp": 0}

def get_headers():
    now = int(time.time())
    if _TOKEN_CACHE["token"] and now < _TOKEN_CACHE["exp"] - 60:
        token = _TOKEN_CACHE["token"]
    else:
        payload = {
            "iss": SA["client_email"],
            "scope": "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/cloud-platform",
            "aud": "https://oauth2.googleapis.com/token",
            "iat": now,
            "exp": now + 3600,
        }
        assertion = jwt.encode(payload, SA["private_key"], algorithm="RS256")
        res = requests.post(
            "https://oauth2.googleapis.com/token",
            data={
                "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                "assertion": assertion,
            },
            timeout=15,
        )
        res.raise_for_status()
        token = res.json()["access_token"]
        _TOKEN_CACHE["token"] = token
        _TOKEN_CACHE["exp"] = now + 3600
    return {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

def parse_val(field):
    if not field:
        return None
    for k in ("stringValue", "integerValue", "booleanValue", "timestampValue"):
        if k in field:
            return field[k]
    return str(field)

def list_users():
    print("\n--- DANH SÁCH TÀI KHOẢN TRÊN CLOUD ---")
    res = requests.get(BASE_URL, headers=get_headers(), timeout=15)
    if res.status_code != 200:
        print("❌ Lỗi:", res.text)
        return
    docs = res.json().get("documents", [])
    if not docs:
        print("(Chưa có tài khoản nào)")
        return
    for doc in docs:
        uid = doc["name"].split("/")[-1]
        f = doc.get("fields", {})
        print(f"UID: {uid}")
        print(f"  Tên: {parse_val(f.get('name'))} | Email: {parse_val(f.get('email'))}")
        deleted_tag = " | ĐÃ XÓA (khóa vĩnh viễn)" if f.get("deleted", {}).get("booleanValue") else ""
        print(f"  Quyền: {parse_val(f.get('role'))} | Trạng thái: {parse_val(f.get('status'))} | Đăng nhập cuối: {parse_val(f.get('lastLogin'))}{deleted_tag}")
        print("-" * 45)

def user_exists(uid):
    res = requests.get(f"{BASE_URL}/{uid}", headers=get_headers(), timeout=15)
    return res.status_code == 200

def patch_field(uid, field_name, value):
    if not user_exists(uid):
        print(f"❌ Không tìm thấy UID '{uid}'. Hãy đăng ký tài khoản trên web trước.")
        return
    url = f"{BASE_URL}/{uid}?updateMask.fieldPaths={field_name}"
    body = {"fields": {field_name: {"stringValue": value}}}
    res = requests.patch(url, headers=get_headers(), json=body, timeout=15)
    if res.status_code == 200:
        print(f"✅ Đã cập nhật {field_name} của {uid} -> {value}")
    else:
        print("❌ Lỗi cập nhật:", res.text)

def set_role(uid, role):
    if role not in ["admin", "creator", "student"]:
        print("⚠️ Quyền không hợp lệ! Chỉ chấp nhận: admin, creator, student")
        return
    patch_field(uid, "role", role)

def lock_user(uid, status):
    if status not in ["locked", "active"]:
        print("⚠️ Trạng thái không hợp lệ! Chỉ chấp nhận: locked, active")
        return
    patch_field(uid, "status", status)

def delete_subcollection(uid, name):
    """Trả về (số mục đã xóa, có lỗi hay không). Có lỗi thì KHÔNG được xóa hồ sơ, tránh để dữ liệu mồ côi."""
    base = f"https://firestore.googleapis.com/v1/projects/{PROJECT_ID}/databases/(default)/documents/users/{uid}/{name}"
    total = 0
    failed = False
    while True:
        res = requests.get(f"{base}?pageSize=300", headers=get_headers(), timeout=15)
        if res.status_code != 200:
            if res.status_code != 404:
                print(f"⚠️ Không đọc được {name}: {res.text[:200]}")
                failed = True
            break
        docs = res.json().get("documents", [])
        if not docs:
            break
        deleted_now = 0
        for d in docs:
            r = requests.delete(f"https://firestore.googleapis.com/v1/{d['name']}", headers=get_headers(), timeout=15)
            if r.status_code == 200:
                deleted_now += 1
            else:
                print(f"⚠️ Không xóa được mục {d['name'].split('/')[-1]}: {r.text[:200]}")
                failed = True
        total += deleted_now
        if deleted_now == 0:
            break  # tránh lặp vô hạn nếu không xóa được
    return total, failed

def delete_auth_user(uid):
    """Xóa tài khoản đăng nhập trong Firebase Authentication (để người dùng không thể đăng nhập lại)."""
    url = f"https://identitytoolkit.googleapis.com/v1/projects/{PROJECT_ID}/accounts:delete"
    res = requests.post(url, headers=get_headers(), json={"localId": uid}, timeout=15)
    if res.status_code == 200 or "USER_NOT_FOUND" in res.text:
        return True
    print("⚠️ Không xóa được tài khoản đăng nhập Firebase Auth:", res.text[:300])
    return False

def mark_deleted(uid):
    """Dự phòng: khóa vĩnh viễn hồ sơ nếu không xóa được tài khoản Auth."""
    url = f"{BASE_URL}/{uid}?updateMask.fieldPaths=status&updateMask.fieldPaths=deleted"
    body = {"fields": {"status": {"stringValue": "locked"}, "deleted": {"booleanValue": True}}}
    res = requests.patch(url, headers=get_headers(), json=body, timeout=15)
    return res.status_code == 200

def delete_user(uid):
    if not user_exists(uid):
        print(f"❌ Không tìm thấy UID '{uid}'.")
        return
    confirm = input(f"⚠️ Xác nhận xóa vĩnh viễn UID '{uid}' và toàn bộ dữ liệu? (gõ 'yes' để xóa): ").strip()
    if confirm.lower() != "yes":
        print("Đã hủy.")
        return
    removed = 0
    any_failed = False
    for name in ("subjects", "archive", "meta"):
        n, failed = delete_subcollection(uid, name)
        removed += n
        any_failed = any_failed or failed
    if any_failed:
        # Còn dữ liệu chưa xóa được: khóa tài khoản, KHÔNG xóa hồ sơ để tránh dữ liệu mồ côi
        if mark_deleted(uid):
            print(f"🔒 Có lỗi khi xóa dữ liệu con của {uid}. Đã khóa tài khoản, hãy chạy lại lệnh xóa sau khi kiểm tra quyền.")
        else:
            print("❌ Có lỗi khi xóa dữ liệu và cũng không khóa được tài khoản.")
        return
    if delete_auth_user(uid):
        res = requests.delete(f"{BASE_URL}/{uid}", headers=get_headers(), timeout=15)
        if res.status_code == 200:
            print(f"🗑️ Đã xóa tài khoản {uid} (kèm {removed} mục dữ liệu con) khỏi Cloud và Firebase Auth.")
        else:
            print("❌ Lỗi xóa hồ sơ:", res.text)
    else:
        if mark_deleted(uid):
            print(f"🔒 Đã xóa {removed} mục dữ liệu con và khóa vĩnh viễn {uid}, nhưng chưa xóa được tài khoản Auth.")
            print("   Hãy xóa thủ công trong Firebase Console → Authentication để người dùng không đăng ký lại cùng email được.")
        else:
            print("❌ Không thể khóa hồ sơ. Hãy kiểm tra quyền của key.json.")


SECRETS_URL = f"https://firestore.googleapis.com/v1/projects/{PROJECT_ID}/databases/(default)/documents/system_secrets/gemini"

def manage_gemini_keys():
    while True:
        res = requests.get(SECRETS_URL, headers=get_headers(), timeout=15)
        keys = []
        model = "gemini-3.8-flash"
        if res.status_code == 200:
            fields = res.json().get("fields", {})
            model = parse_val(fields.get("model")) or model
            arr = fields.get("keys", {}).get("arrayValue", {}).get("values", [])
            keys = [parse_val(v) for v in arr if parse_val(v)]
        print(f"\n--- KHO GEMINI API KEY CLOUD (Model: {model}) ---")
        if not keys:
            print("(Chưa có key nào)")
        else:
            for i, k in enumerate(keys, 1):
                masked = f"{k[:8]}...{k[-4:]}" if len(k) > 12 else "****"
                print(f"  [{i}] {masked}")
        print("[1] Thêm API Key mới")
        print("[2] Xóa API Key theo số thứ tự")
        print("[3] Đổi tên Model Gemini")
        print("[0] Quay lại")
        c = input("Chọn: ").strip()
        if c == "0":
            break
        elif c == "1":
            raw = input("Dán API Key (nhiều key cách nhau bởi dấu phẩy): ").strip()
            new_items = [x.strip() for x in raw.split(",") if x.strip()]
            for x in new_items:
                if x not in keys:
                    keys.append(x)
            _save_secrets(keys, model)
        elif c == "2":
            raw_idx = input("Nhập số thứ tự key cần xóa: ").strip()
            if not raw_idx.isdigit():
                print("⚠️ Vui lòng nhập số thứ tự hợp lệ.")
                continue
            idx = int(raw_idx) - 1
            if 0 <= idx < len(keys):
                keys.pop(idx)
                _save_secrets(keys, model)
        elif c == "3":
            m = input("Nhập tên model mới (VD: gemini-3.8-flash): ").strip()
            if m and re.fullmatch(r"[A-Za-z0-9.\-]{3,60}", m):
                model = m
                _save_secrets(keys, model)

def _save_secrets(keys, model):
    body = {
        "fields": {
            "model": {"stringValue": model},
            "keys": {"arrayValue": {"values": [{"stringValue": k} for k in keys]}}
        }
    }
    res = requests.patch(f"{SECRETS_URL}?updateMask.fieldPaths=model&updateMask.fieldPaths=keys", headers=get_headers(), json=body, timeout=15)
    if res.status_code == 200:
        print(f"✅ Đã cập nhật {len(keys)} key (model: {model}) lên Firestore!")
    else:
        print("❌ Lỗi:", res.text)

while True:
    print("\n=== QUẢN TRỊ ADMIN QUIZMASTER (TERMUX) ===")
    print("[1] Xem danh sách tài khoản")
    print("[2] Cấp / Đổi quyền (admin / creator / student)")
    print("[3] Khóa / Mở khóa tài khoản (locked / active)")
    print("[4] Xóa tài khoản")
    print("[5] Quản lý kho Gemini API Key (Cloud)")
    print("[0] Thoát")
    choice = input("Chọn lệnh: ").strip()

    if choice == "1":
        list_users()
    elif choice == "2":
        uid = input("Nhập UID: ").strip()
        role = input("Nhập quyền mới (admin / creator / student): ").strip()
        set_role(uid, role)
    elif choice == "3":
        uid = input("Nhập UID: ").strip()
        st = input("Nhập trạng thái (locked / active): ").strip()
        lock_user(uid, st)
    elif choice == "4":
        uid = input("Nhập UID cần xóa: ").strip()
        delete_user(uid)
    elif choice == "5":
        manage_gemini_keys()
    elif choice == "0":
        break
