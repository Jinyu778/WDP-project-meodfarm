import hashlib
import json
import secrets
import string
from json import JSONDecodeError
from .jwt_auth import require_jwt, goaway_loggedin_users
from flask import Blueprint, request, jsonify, render_template, g, make_response, redirect, abort, render_template_string, has_request_context
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
import mysql.connector
import jwt
import datetime
import random
import string

users_bp = Blueprint("users", __name__)
roles_bp = Blueprint("roles", __name__)

DB_CONFIG = { 'user': 'administrator', 'host': 'db.wilsoon.dev', 'password': 'E,e)e9EKe*WRaKW5c>%', 'database': 'meod_farm' }

pw_hasher = PasswordHasher()
JWT_SECRET_KEY = "TQ5ZqKfQDsbh2DR6WQQ6NynP9XDP33X1M2Zcmw8A"

db_pool = mysql.connector.pooling.MySQLConnectionPool(pool_name="wdp_pool", pool_size=8, **DB_CONFIG )

def get_db():
    if 'db' not in g:
        g.db = db_pool.get_connection()

    return g.db


# Will verify uniqueness of existing support ID, issue new one if duplicate
def generate_support_id(cursor, old_support_id=None):
    support_id = old_support_id
    if support_id is None:
        chars = ''.join(random.choices(string.ascii_uppercase, k=8))
        support_id = f"{chars[:4]}-{chars[4:]}"

    while True:
        cursor.execute("SELECT COUNT(*) FROM users WHERE support_id = %s", (support_id,))
        if cursor.fetchone()[0] == 0:
            return support_id

        chars = ''.join(random.choices(string.ascii_uppercase, k=8))
        support_id = f"{chars[:4]}-{chars[4:]}"


def generate_token(user_id, role, remember_me=False):
    duration = datetime.timedelta(days=7) if remember_me else datetime.timedelta(hours=24)
    exp_time = datetime.datetime.now(datetime.UTC) + duration

    # NOTE: Currently set to 7 days if remember me is enabled, otherwise 24 hours. Can technically start thinking if you wanna do refresh token strategy
    token_payload = {
        'user_id': user_id,
        'role': role,
        'exp': exp_time
    }

    return jwt.encode(token_payload, JWT_SECRET_KEY, algorithm='HS256')


def anonymize_ip(ip_address):
    if not ip_address:
        return None

    # IPv6
    if ':' in ip_address:
        # Keep first 3 groups nly
        parts = ip_address.split(':')
        if len(parts) > 3:
            return ":".join(parts[:3]) + "::"
        return ip_address

    # IPv4
    if '.' in ip_address:
        parts = ip_address.split('.')
        if len(parts) > 3:
            return ".".join(parts[:3]) + ".0"

    return ip_address


def log_audit(user_id=None, action=None, details=None, ip_address=None, user_agent=None):
    conn = get_db()
    cursor = conn.cursor()

    if user_id is None:
        if has_request_context() and hasattr(request, 'user_id'):
            user_id = request.user_id
        else:
            user_id = 0

    ip = anonymize_ip(ip_address or (request.remote_addr if has_request_context() else None))

    try:
        query = "INSERT INTO user_audit_logs (user_id, action, details, ip_address, user_agent) VALUES (%s, %s, %s, %s, %s)"
        if isinstance(details, (dict, list)):
            details = json.dumps(details)

        default_agent = request.user_agent.string if has_request_context() else None
        cursor.execute(query, (user_id, action, details, ip, user_agent or default_agent))
        # Note: Do not commit here. Parent route commits and rollbacks as needed.

    except Exception as e:
        print(f"AUDIT LOG ERROR: {e}")
    finally:
        cursor.close()


def check_hierarchy(actor_user_id, target_role_id):
    conn = get_db()
    with conn.cursor() as cursor:
        cursor.execute("SELECT r.priority FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = %s", (actor_user_id,))
        actor_result = cursor.fetchone()

        cursor.execute("SELECT priority FROM roles WHERE id = %s", (target_role_id,))
        target_result = cursor.fetchone()

    if not actor_result or not target_result:
        return False

    actor_priority = actor_result[0]
    target_priority = target_result[0]

    return actor_priority >= target_priority


def check_permission(user_id, permission_identifier):
    conn = get_db()
    cursor = conn.cursor()

    query = """
            SELECT 1
            FROM permissions p
                     JOIN role_permissions rp ON p.id = rp.permission_id
                     JOIN users u ON u.role_id = rp.role_id
            WHERE u.id = %s \
              AND p.identifier = %s
              -- Exclude explicit revocations
              AND p.id NOT IN (SELECT permission_id FROM user_permissions WHERE user_id = %s AND is_granted = FALSE)
            UNION
            -- Include explicit grants
            SELECT 1
            FROM permissions p
                     JOIN user_permissions up ON p.id = up.permission_id
            WHERE up.user_id = %s
              AND up.is_granted = TRUE
              AND p.identifier = %s
            """

    cursor.execute(query, (user_id, permission_identifier, user_id, user_id, permission_identifier))
    result = cursor.fetchone()
    cursor.close()
    return result is not None


### User-specific routes

@users_bp.route('/admin/staff', methods=['GET'])
@require_jwt
def staff():
    g.section = "Manage Staff & Leaders"
    g.permission_node = "user.view_list"
    user_id = request.user_id
    if not check_permission(user_id, g.permission_node):
        abort(401)

    return render_template('users/manage_staff_leaders.html')


@users_bp.route('/admin/staff/edit/<int:target_user_id>', methods=['GET'])
@require_jwt
def staff_edit(target_user_id):
    g.section = 'Edit User'
    g.permission_node = 'user.view_details'  # Check view details first, upon submit check edit_role, edit_status, edit_permissions
    user_id = request.user_id
    if not check_permission(user_id, g.permission_node):
        abort(401)

    conn = get_db()
    cursor = conn.cursor(dictionary=True);
    cursor.execute('SELECT role_id, status FROM users WHERE id = %s', (target_user_id,))
    current_user = cursor.fetchone()
    if not current_user:
        return jsonify({'error': 'User not found'}), 404

    target_role_id = current_user['role_id']
    if user_id != target_user_id:
        if not check_hierarchy(user_id, target_role_id):
            g.body_message = "You are not allowed to edit this user as they have a higher rank than you."
            abort(403)

    return render_template('users/edit_staff_leader.html', user_id=target_user_id)


@users_bp.route('/admin/roles/edit/<int:target_role_id>', methods=['GET'])
@require_jwt
def role_edit(target_role_id):
    g.section = 'Edit Role'
    g.permission_node = 'role.view_details'
    user_id = request.user_id
    if not check_permission(user_id, g.permission_node):
        abort(401)

    if not check_hierarchy(request.user_id, target_role_id):
        g.body_message = "You are not allowed to edit this role as it has a higher priority than your current role."
        abort(403)

    return render_template('users/edit_role.html', role_id=target_role_id)


@users_bp.route('/auth', methods=['GET'])
@goaway_loggedin_users
def html_auth():
    return render_template('users/auth.html')


@users_bp.route('/setup', methods=['GET'])
@goaway_loggedin_users
def html_setup():
    raw_token = request.args.get('token')
    message = None

    if not raw_token:
        message = "You are missing an invite token."
    else:
        token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
        conn = get_db()
        with conn.cursor() as cursor:
            query = "SELECT id FROM users WHERE invite_token_hash = %s AND status = 'pending_setup'"
            cursor.execute(query, (token_hash,))
            result = cursor.fetchone()

            if not result:
                message = "The invite link you have provided is invalid."

    if message:
        html = f"""
            <!DOCTYPE html>
            <html>
              <body>
                <script>
                    sessionStorage.setItem('temp_auth_message', "{message}");
                    window.location.href = "/auth";
                </script>
              </body>
            </html>
        """
        return render_template_string(html)

    return render_template('users/setup.html')


@users_bp.route('/reset-password', methods=['GET'])
def html_reset_password():
    return render_template('users/reset-password.html')


@users_bp.route('/admin/support', methods=['GET'])
@require_jwt
def html_support():
    if not check_permission(request.user_id, "user.view_details"):
        g.section = "Edit Support User"
        g.permission_node = "user.view_details"
        abort(401)
    return render_template('users/edit_support_user.html')


# Create user/Register
# Frontend work: Hash email_blind_index using SHA-256 in UTF-8 encoding.
# Body must contain: `email_blind_index`, 'password', 'public_key', 'encrypted_private_key_primary', 'kdf_salt_primary', 'encrypted_private_key_recovery', 'kdf_salt_recovery', 'encrypted_profile_blob'
# NOTE: This 'password' should already be hashed on the frontend. Argon2 will hash it again here for additional security before storing.
@users_bp.route('/api/users', methods=['POST'])
def register():
    data = request.json
    if data is None or any(key not in data for key in
                           ['email_blind_index', 'password', 'public_key', 'encrypted_private_key_primary',
                            'kdf_salt_primary', 'encrypted_private_key_recovery', 'kdf_salt_recovery',
                            'encrypted_profile_blob', 'support_id']):
        return jsonify({'error': 'Missing required fields'}), 400
    conn = get_db()
    cursor = conn.cursor()
    try:
        blind_email = data['email_blind_index']
        if len(blind_email) != 64:
            return jsonify({'error': "The email hash must be 64 characters."}), 400

        cursor.execute('SELECT id FROM users WHERE email_blind_index = %s', (blind_email,))
        if cursor.fetchone():
            return jsonify({'error': 'User already exists'}), 400

        if not isinstance(data['password'], str):
            return jsonify({'error': "Password must be a string."}), 400

        password_hash = pw_hasher.hash(data['password'])

        cursor.execute("SELECT id FROM roles WHERE name = 'Buyer'")
        role_result = cursor.fetchone()
        if not role_result:
            return jsonify({'error': "The default Buyer role was not found."}), 500

        old_support_id = data.get('support_id')
        support_id = generate_support_id(cursor, old_support_id)
        modified = support_id != old_support_id

        role_id = role_result[0]
        cursor.execute(
            'INSERT INTO users (email_blind_index, password_hash, public_key, encrypted_private_key_primary, kdf_salt_primary, encrypted_private_key_recovery, kdf_salt_recovery, encrypted_profile_blob, role_id, support_id, status) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, \'active\')',
            (
                blind_email, password_hash, data['public_key'], data['encrypted_private_key_primary'],
                bytes.fromhex(data['kdf_salt_primary']), data['encrypted_private_key_recovery'],
                bytes.fromhex(data['kdf_salt_recovery']), bytes.fromhex(data['encrypted_profile_blob']), role_id, support_id))
        new_user_id = cursor.lastrowid
        log_audit(user_id=new_user_id, action='USER_REGISTER', details={'support_id': support_id, 'role': 'Buyer'})
        conn.commit()
        return_payload = {'id': new_user_id}
        if modified:
            return_payload['new_support_id'] = support_id
        return jsonify(return_payload)
    except Exception as e:
        conn.rollback()
        return jsonify({'error': str(e)}), 500
    finally:
        cursor.close()


# Login
# Frontend work: Hash email_blind_index using SHA-256 in UTF-8 encoding.
# Body must contain: 'email_blind_index', 'password'
# Same as register, the 'password' should already be hashed once by the frontend.
@users_bp.route('/api/users/auth', methods=['POST'])
def login():
    data = request.json
    conn = get_db()
    cursor = conn.cursor(dictionary=True)
    if not data or 'email_blind_index' not in data or 'password' not in data:
        return jsonify({'error': 'Missing email or password'}), 400

    try:
        blind_email = data['email_blind_index']
        if len(blind_email) != 64:
            return jsonify({'error': "The email hash must be 64 characters."}), 400

        query = "SELECT u.id, u.password_hash, u.status, r.name as role_name, u.encrypted_private_key_primary, u.kdf_salt_primary, u.encrypted_profile_blob FROM users u JOIN roles r ON u.role_id = r.id WHERE u.email_blind_index = %s"
        cursor.execute(query, (blind_email,))
        user = cursor.fetchone()

        if not user:
            log_audit(user_id=0, action='LOGIN_FAILED', details={'reason': 'user_not_found', 'email_hash': blind_email[:8] + '...'})
            conn.commit()
            return jsonify({"error": "Invalid email or password."}), 401

        try:
            pw_hasher.verify(user['password_hash'], data['password'])
        except VerifyMismatchError:
            log_audit(user_id=user['id'], action='LOGIN_FAILED', details={'reason': 'invalid_password'})
            conn.commit()
            return jsonify({"error": "Invalid email or password."}), 401

        if user['status'] != 'active':
            log_audit(user_id=user['id'], action='LOGIN_FAILED', details={'reason': 'account_not_active', 'status': user['status']})
            conn.commit()
            return jsonify({"error": "Your account is not active."}), 403

        log_audit(user_id=user['id'], action='LOGIN_SUCCESS', details={'role': user['role_name'], 'remember_me': data.get('rememberMe', False)})
        conn.commit()
        token = generate_token(user['id'], user['role_name'], remember_me=data.get('rememberMe'))
        resp = make_response(jsonify({"user_id": user['id'], "role": user['role_name'], "encrypted_private_key_primary": user['encrypted_private_key_primary'], "kdf_salt_primary": user['kdf_salt_primary'].hex(), "encrypted_profile_blob": user['encrypted_profile_blob'].hex()}))
        resp.set_cookie('auth_token', token, httponly=True, secure=False)
        return resp
    finally:
        cursor.close()


@users_bp.route('/api/users/logout', methods=['GET'])
def logout():
    # Try to get user_id from JWT if available
    try:
        token = request.cookies.get('auth_token')
        if token:
            payload = jwt.decode(token, JWT_SECRET_KEY, algorithms=['HS256'])
            user_id = payload.get('user_id')
            if user_id:
                conn = get_db()
                cursor = conn.cursor()
                try:
                    log_audit(user_id=user_id, action='LOGOUT', details={})
                    conn.commit()
                except:
                    pass
                finally:
                    cursor.close()
    except:
        pass
    
    resp = make_response(render_template('users/logout.html'))
    resp.set_cookie('auth_token', "", expires=0, httponly=True, secure=False)
    return resp


@users_bp.route('/api/users/lookup', methods=['GET'])
@require_jwt
def lookup_user():
    if not check_permission(request.user_id, 'user.view_details'):
        return jsonify({'error': 'Insufficient permissions'}), 403

    support_id = request.args.get('support_id')

    if not support_id:
        return jsonify({'error': 'Missing support_id parameter'}), 400

    conn = get_db()
    with conn.cursor(dictionary=True) as cursor:
        cursor.execute("SELECT id FROM users WHERE support_id = %s", (support_id,))
        user = cursor.fetchone()

        if not user:
            return jsonify({'error': 'User not found'}), 404

        return jsonify({'id': user['id']})


# Invite Leader
# Body must contain email_blind_index, email_mask and display_name
@users_bp.route('/api/users/invite/leader', methods=['POST'])
@require_jwt
def invite_leader():
    if not check_permission(request.user_id, 'user.add_leader'):
        return jsonify({'error': 'Insufficient permissions'}), 403

    data = request.json

    if not data or any(key not in data for key in ['email_blind_index', 'email_mask', 'display_name']):
        return jsonify({'error': 'You are missing required fields.'}), 400

    conn = get_db()
    cursor = conn.cursor()
    try:
        cursor.execute('SELECT id FROM users WHERE email_blind_index = %s', (data['email_blind_index'],))
        if cursor.fetchone():
            return jsonify({'error': 'User already exists.'}), 400

        cursor.execute("SELECT id FROM roles WHERE name = 'Leader'")
        role_result = cursor.fetchone()
        if not role_result:
            return jsonify({'error': "Configuration Error: The 'Leader' role does not exist."}), 500

        raw_token = secrets.token_urlsafe(32)
        hashed_token = hashlib.sha256(raw_token.encode('utf-8')).hexdigest()
        expires_at = datetime.datetime.now() + datetime.timedelta(days=7)
        role_id = role_result[0]
        query = "INSERT INTO users (email_blind_index, role_id, status, display_name, email_mask, password_hash, public_key, encrypted_profile_blob, invite_token_hash, invite_expiry) VALUES (%s, %s, 'pending_setup', %s, %s, NULL, NULL, NULL, %s, %s)"

        cursor.execute(query, (data['email_blind_index'], role_id, data['display_name'], data['email_mask'], hashed_token, expires_at))
        log_audit(action='INVITE_LEADER', details={'invited_name': data['display_name']})

        conn.commit()

        return jsonify({'message': 'Leader invited.', 'id': cursor.lastrowid, 'invite_token': raw_token})
    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


# Invite Staff
# Body must contain email_blind_index, email_mask and display_name
@users_bp.route('/api/users/invite/staff', methods=['POST'])
@require_jwt
def invite_staff():
    if not check_permission(request.user_id, 'user.add_staff'):
        return jsonify({'error': 'Insufficient permissions'}), 403

    data = request.json

    if not data or any(key not in data for key in ['email_blind_index', 'email_mask', 'display_name']):
        return jsonify({'error': 'You are missing required fields.'}), 400

    conn = get_db()
    cursor = conn.cursor()
    try:
        cursor.execute('SELECT id FROM users WHERE email_blind_index = %s', (data['email_blind_index'],))
        if cursor.fetchone():
            return jsonify({'error': 'User already exists.'}), 400

        cursor.execute("SELECT id FROM roles WHERE name = 'Staff'")
        role_result = cursor.fetchone()
        if not role_result:
            return jsonify({'error': "Configuration Error: The 'Staff' role does not exist."}), 500

        raw_token = secrets.token_urlsafe(32)
        hashed_token = hashlib.sha256(raw_token.encode('utf-8')).hexdigest()
        expires_at = datetime.datetime.now() + datetime.timedelta(days=7)
        role_id = role_result[0]
        query = "INSERT INTO users (email_blind_index, role_id, status, display_name, email_mask, password_hash, public_key, encrypted_profile_blob, invite_token_hash, invite_expiry) VALUES (%s, %s, 'pending_setup', %s, %s, NULL, NULL, NULL, %s, %s)"

        cursor.execute(query, (data['email_blind_index'], role_id, data['display_name'], data['email_mask'], hashed_token, expires_at))
        log_audit(action='INVITE_STAFF', details={'invited_name': data['display_name']})

        conn.commit()

        return jsonify({'message': 'Staff invited.', 'id': cursor.lastrowid, 'invite_token': raw_token})
    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


@users_bp.route('/api/users/setup', methods=['POST'])
def finish_setup():
    data = request.json
    raw_token = data.get('token')

    if not raw_token:
        return jsonify({'error': 'Missing invite token'}), 400

    token_hash = hashlib.sha256(raw_token.encode()).hexdigest()

    conn = get_db()
    cursor = conn.cursor()

    try:
        query = "SELECT u.id, u.email_blind_index, u.invite_expiry, r.name AS role_name FROM users u JOIN roles r ON u.role_id = r.id WHERE u.invite_token_hash = %s AND u.status = 'pending_setup'"
        cursor.execute(query, (token_hash,))
        user = cursor.fetchone()

        if not user:
            return jsonify({'error': 'Invalid or expired invite link.'}), 400

        user_id, blind_index, expires_at, role_name = user
        blind_index = blind_index.decode('utf-8')
        if datetime.datetime.now() > expires_at:
            return jsonify({'error': 'This invite has expired.'}), 400

        if data['email_blind_index'] != blind_index:
            return jsonify({'error': 'Email address does not match the invitation. Contact the staff who invited you for assistance.'}), 400

        password_hash = pw_hasher.hash(data['password'])

        support_id = generate_support_id(cursor)
        update_query = "UPDATE users SET password_hash = %s, public_key = %s, encrypted_private_key_primary = %s, kdf_salt_primary = %s, encrypted_private_key_recovery = %s, kdf_salt_recovery = %s, encrypted_profile_blob = %s, support_id = %s, status = 'active', invite_token_hash = NULL, invite_expiry = NULL WHERE id = %s"
        cursor.execute(update_query, (password_hash, data['public_key'], data['encrypted_private_key_primary'], bytes.fromhex(data['kdf_salt_primary']), data['encrypted_private_key_recovery'], bytes.fromhex(data['kdf_salt_recovery']), bytes.fromhex(data['encrypted_profile_blob']), support_id, user_id))
        log_audit(action='ACCOUNT_SETUP', details={'support_id': support_id})
        conn.commit()

        return_payload = {
            'message': 'Account set up successfully.'
        }

        if role_name == 'Leader':
            return_payload['support_id'] = support_id

        return jsonify(return_payload), 200

    except Exception as e:
        conn.rollback()
        print(e)
        return jsonify({"error": "An error occurred during setup."}), 500
    finally:
        cursor.close()


# List Users
@users_bp.route('/api/users', methods=['GET'])
@require_jwt
def list_users():
    if not check_permission(request.user_id, 'user.view_list'):
        return jsonify({'error': 'Insufficient permissions', 'node': 'user.view_list'}), 403
    conn = get_db()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute("SELECT r.priority FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = %s", (request.user_id,))
        actor_row = cursor.fetchone()
        actor_priority = actor_row['priority'] if actor_row else 0

        cursor.execute("SELECT u.id, r.name as role, r.priority as role_priority, u.status, u.created_at, u.encrypted_profile_blob, u.email_mask, u.display_name FROM users u JOIN roles r ON u.role_id = r.id WHERE r.name != 'Buyer' AND r.priority <= %s", (actor_priority,))
        users_dict = cursor.fetchall()

        cursor.execute("SELECT up.user_id, p.identifier, up.is_granted FROM user_permissions up JOIN permissions p ON up.permission_id = p.id")
        all_overrides = cursor.fetchall()
        permissions_map = {}
        for row in all_overrides:
            user_id = row['user_id']
            if user_id not in permissions_map:
                permissions_map[user_id] = []

            permissions_map[user_id].append({
                "identifier": row['identifier'],
                "is_granted": bool(row['is_granted'])
            })

        for u in users_dict:
            if u['encrypted_profile_blob']:
                u['encrypted_profile_blob'] = u['encrypted_profile_blob'].hex()

            u['permission_overrides'] = permissions_map.get(u['id'], [])

        return jsonify(users_dict)
    finally:
        cursor.close()


# Get User
# Will never include support_id since you shouldn't be able to identify user by support id
@users_bp.route('/api/users/<int:user_id>', methods=['GET'])
@require_jwt
def get_user(user_id):
    if not check_permission(request.user_id, 'user.view_details'):
        return jsonify({'error': 'Insufficient permissions', 'node': 'user.view_details'}), 403

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        query = "SELECT u.id, u.status, u.role_id, r.name as role_name, u.created_at, u.encrypted_profile_blob, u.email_mask, u.display_name FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = %s"
        cursor.execute(query, (user_id,))
        user = cursor.fetchone()

        if not user:
            return jsonify({"error": "User not found"}), 404

        if user['encrypted_profile_blob']:
            user['encrypted_profile_blob'] = user['encrypted_profile_blob'].hex()

        perm_query = "SELECT p.identifier, up.is_granted FROM user_permissions up JOIN permissions p ON up.permission_id = p.id WHERE up.user_id = %s"
        cursor.execute(perm_query, (user_id,))
        overrides = cursor.fetchall()
        user['permissions'] = [
            {
                "identifier": str(row['identifier']),
                "is_granted": bool(row['is_granted'])
            }
            for row in overrides
        ]
        return jsonify(user), 200

    finally:
        cursor.close()


# JSON Body must contain: 'email_blind_index', 'new_password', 'encrypted_private_key_primary', 'kdf_salt_primary'
# Frontend needs to decrypt recovery vault, re-encrypt private key with new password, and hash new password.
# Not implemented yet: Burn recovery code and force user to recreate. As such, recovery code currently stays the same even when primary private key is reset.
@users_bp.route('/api/users/reset-password', methods=['POST'])
def reset_password():
    data = request.json
    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        blind_index = data['email_blind_index']
        cursor.execute("SELECT id FROM users WHERE email_blind_index = %s", (blind_index,))
        user = cursor.fetchone()

        if not user:
            return jsonify({"error": "User not found"}), 404

        new_password_hash = pw_hasher.hash(data['new_password'])

        query = "UPDATE users SET password_hash = %s, encrypted_private_key_primary = %s, kdf_salt_primary = %s, encrypted_private_key_recovery = %s, kdf_salt_recovery = %s WHERE id = %s"
        cursor.execute(query, (new_password_hash, data['encrypted_private_key_primary'],
                               bytes.fromhex(data['kdf_salt_primary']),
                               data['encrypted_private_key_recovery'],
                               bytes.fromhex(data['kdf_salt_recovery']),
                               user['id']))

        log_audit(user_id=user['id'], action='PASSWORD_RESET', details={'method': 'recovery_key'})
        conn.commit()
        return jsonify({"message": "Password reset successful. You can now log in."}), 200

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


@users_bp.route('/api/users/recovery-lookup', methods=['POST'])
def get_recovery_info():
    data = request.json
    conn = get_db()
    cursor = conn.cursor(dictionary=True)
    try:
        query = "SELECT encrypted_private_key_recovery, kdf_salt_recovery FROM users WHERE email_blind_index = %s"
        cursor.execute(query, (data['email_blind_index'],))
        user = cursor.fetchone()

        if not user:
            return jsonify({"error": "User not found"}), 404

        return jsonify({
            "encrypted_private_key_recovery": user['encrypted_private_key_recovery'],
            "kdf_salt_recovery": user['kdf_salt_recovery'].hex()
        })
    finally:
        cursor.close()


# Edit User
# JSON body should contain any of the following fields to update: 'role_name', 'status', 'permissions'
# An empty permissions array will CLEAR all overrides.
@users_bp.route('/api/users/<int:user_id>', methods=['PUT'])
@require_jwt
def update_user(user_id):
    # Granular permissions (edit_status, edit_role, etc. found inside)

    data = request.json
    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        cursor.execute('SELECT role_id, status FROM users WHERE id = %s', (user_id,))
        current_user = cursor.fetchone()
        if not current_user:
            return jsonify({'error': 'User not found'}), 404

        target_role_id = current_user['role_id']
        if request.user_id != user_id:
            if not check_hierarchy(request.user_id, target_role_id):
                return jsonify({'error': 'You cannot edit a user with a higher rank.'}), 403

        updates = []
        params = []
        audit_details = {}
        changes_made = False

        if 'role_name' in data:
            if not check_permission(request.user_id, 'user.edit_role'):
                return jsonify({'error': 'Insufficient permissions to modify user role', 'node': 'user.edit_role'}), 403
            cursor.execute('SELECT id FROM roles WHERE name = %s', (data['role_name'],))
            new_role = cursor.fetchone()
            if not new_role:
                return jsonify({'error': 'Role not found'}), 400

            new_role_id = new_role['id']
            if not check_hierarchy(request.user_id, new_role_id):
                return jsonify({'error': 'Hierarchy Violation: You cannot promote a user to a rank equal to or higher than your own.'}), 403

            if new_role_id != current_user['role_id']:
                updates.append("role_id = %s")
                params.append(new_role['id'])
                audit_details['role_change'] = {'from': current_user['role_id'], 'to': new_role['id']}
                changes_made = True

        if 'display_name' in data:
            updates.append("display_name = %s")
            params.append(data['display_name'])

        if 'email_mask' in data:
            updates.append("email_mask = %s")
            params.append(data['email_mask'])

        if 'status' in data:
            if not check_permission(request.user_id, 'user.edit_status'):
                return jsonify({'error': 'Insufficient permissions to modify user status', 'node': 'user.edit_status'}), 403
            if data['status'] not in ('active', 'inactive'):
                return jsonify({'error': 'Invalid user status provided.'}), 400

            if data['status'] != current_user['status']:
                updates.append("status = %s")
                params.append(data['status'])
                audit_details['status_change'] = {'from': current_user['status'], 'to': data['status']}
                changes_made = True

        if updates:
            params.append(user_id)
            audit_details['applied_user_id'] = user_id
            query = f"UPDATE users SET {', '.join(updates)} WHERE id = %s"
            cursor.execute(query, tuple(params))

        # Expected JSON: "permissions": [ { "identifier": "order.view", "is_granted": false }, ... ]
        if 'permissions' in data and isinstance(data['permissions'], list):
            if not check_permission(request.user_id, 'user.edit_permissions'):
                return jsonify({'error': 'Insufficient permissions to modify user permissions', 'node': 'user.edit_permissions'}), 403
            cursor.execute("DELETE FROM user_permissions WHERE user_id = %s", (user_id,))

            if data['permissions']:
                values_to_insert = []
                audit_details['permissions_sync'] = []
                audit_details['failed'] = []

                for perm in data['permissions']:
                    identifier = perm.get('identifier')
                    is_granted = perm.get('is_granted')

                    if identifier and is_granted is not None:
                        cursor.execute("SELECT id FROM permissions WHERE identifier = %s", (identifier,))
                        p_row = cursor.fetchone()

                        if p_row:
                            values_to_insert.append((user_id, p_row['id'], is_granted))

                            type_str = "Grant" if is_granted else "Revoke"
                            audit_details['permissions_sync'].append(f"{type_str} {identifier}")
                        else:
                            audit_details['failed'].append(f"Invalid identifier: {identifier}")

                if values_to_insert:
                    cursor.executemany(
                        "INSERT INTO user_permissions (user_id, permission_id, is_granted) VALUES (%s, %s, %s)",
                        values_to_insert)

            changes_made = True

        if changes_made:
            log_audit(action='USER_UPDATE', details=audit_details)
            conn.commit()
            return jsonify({"message": "User updated", "changes": audit_details}), 200
        else:
            return jsonify({"message": "No changes made."}), 200

    except Exception as e:
        conn.rollback()
        return jsonify({'error': str(e)}), 500
    finally:
        cursor.close()


# Delete User
@users_bp.route('/api/users/<int:user_id>', methods=['DELETE'])
@require_jwt
def delete_user(user_id):
    if not check_permission(request.user_id, 'user.delete'):
        return jsonify({'error': 'Insufficient permissions to modify user status', 'node': 'user.delete'}), 403

    conn = get_db()
    cursor = conn.cursor(dictionary=True)
    cursor.execute('SELECT role_id, status FROM users WHERE id = %s', (user_id,))
    target_user = cursor.fetchone()
    if not target_user:
        return jsonify({'error': 'User not found'}), 404

    target_role_id = target_user['role_id']
    if request.user_id == user_id:
        return jsonify({'error': 'You cannot delete yourself.'}), 403

    if not check_hierarchy(request.user_id, target_role_id):
        return jsonify({'error': 'You cannot delete a user with a higher rank than you.'}), 403

    try:
        cursor.execute('DELETE FROM users WHERE id = %s', (user_id,))
        if cursor.rowcount == 0:
            return jsonify({"error": "User not found."}), 404

        log_audit(action='USER_DELETE', details={"user_id": user_id})

        conn.commit()
        return jsonify({'message': 'User has been deleted.'})
    except mysql.connector.IntegrityError as e:
        conn.rollback()
        # Error 1451 is "Cannot delete or update a parent row: a foreign key constraint fails"
        if e.errno == 1451:
            return jsonify({
                "error": "Cannot delete user.",
                "reason": "User has active orders or history.",
            }), 409
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


### Role-specific routes


# Manage Roles screen
@roles_bp.route('/admin/roles', methods=['GET'])
@require_jwt
def roles():
    g.section = "Manage Roles"
    g.permission_node = "role.view_list"
    user_id = request.user_id
    if not check_permission(user_id, g.permission_node):
        abort(401)
    return render_template('users/manage_roles.html')


@users_bp.route('/admin/security', methods=['GET'])
@require_jwt
def security_logs():
    g.section = "Security Logs"
    g.permission_node = "security.audit"
    if not check_permission(request.user_id, g.permission_node):
        abort(401)
    return render_template('users/security_logs.html')


# List Roles
@roles_bp.route('/api/roles', methods=['GET'])
@require_jwt
def list_roles():
    if not check_permission(request.user_id, 'role.view_list'):
        return jsonify({'error': 'Insufficient permissions', 'node': 'role.view_list'}), 403
    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    cursor.execute("SELECT r.priority FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = %s", (request.user_id,))
    actor_row = cursor.fetchone()
    actor_priority = actor_row['priority'] if actor_row else 0

    query = "SELECT r.id, r.name, r.description, r.is_system_role, r.priority, r.created_at, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) as user_count, IF(COUNT(rp.permission_id) = 0, JSON_ARRAY(), JSON_ARRAYAGG(rp.permission_id)) as permissions FROM roles r LEFT JOIN role_permissions rp ON r.id = rp.role_id WHERE r.priority <= %s GROUP BY r.id"
    try:
        cursor.execute(query, (actor_priority,))
        roles_dict = cursor.fetchall()
        for role in roles_dict:
            if isinstance(role['permissions'], str):
                role['permissions'] = json.loads(role['permissions'])

        return jsonify(roles_dict)
    finally:
        cursor.close()


# Get Role
@roles_bp.route('/api/roles/<int:role_id>', methods=['GET'])
@require_jwt
def get_role(role_id):
    if not check_permission(request.user_id, 'role.view_details'):
        return jsonify({'error': 'Insufficient permissions', 'node': 'role.view_details'}), 403
    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        query = "SELECT r.id, r.name, r.description, r.is_system_role, r.priority, r.created_at, IF(COUNT(rp.permission_id) = 0, JSON_ARRAY(), JSON_ARRAYAGG(rp.permission_id)) as permissions FROM roles r LEFT JOIN role_permissions rp ON r.id = rp.role_id WHERE r.id = %s GROUP BY r.id"
        cursor.execute(query, (role_id,))
        role = cursor.fetchone()

        if not role:
            return jsonify({"error": "Role not found."}), 404

        if isinstance(role['permissions'], str):
            role['permissions'] = json.loads(role['permissions'])

        return jsonify(role), 200

    finally:
        cursor.close()


# Create Role
# JSON body must contain 'name', 'description', 'is_system_role'
# 'is_system_role' prevents role from being deleted.
@roles_bp.route('/api/roles', methods=['POST'])
@require_jwt
def create_role():
    if not check_permission(request.user_id, 'role.create'):
        return jsonify({'error': 'Insufficient permissions', 'node': 'role.create'}), 403
    data = request.json
    if not data or any(key not in data for key in ['name', 'description', 'priority', 'is_system_role']):
        return jsonify({"error": "Missing required fields."}), 400

    conn = get_db()
    cursor = conn.cursor()

    try:
        cursor.execute('INSERT INTO roles (name, description, is_system_role) VALUES (%s, %s, %s)',
                       (data['name'], data.get('description', ''), data.get('is_system_role', False)))
        log_audit(action='ROLE_CREATE', details={"name": data['name'], "description": data['description'],
                                                 'is_system_role': data['is_system_role']})

        conn.commit()
        return jsonify({'id': cursor.lastrowid})
    except mysql.connector.IntegrityError as e:
        conn.rollback()
        if e.errno == 1062:
            return jsonify({'error': 'Role name already exists.'}), 400
        return jsonify({'error': str(e)}), 500


# Edit Role
# Body needs to contain any of the following: 'name', 'description', 'permissions' (list of permission IDs)
# An empty permissions list will remove all permissions from the role.
@roles_bp.route('/api/roles/<int:role_id>', methods=['PUT'])
@require_jwt
def update_role(role_id):
    # Granular permissions

    if not check_hierarchy(request.user_id, role_id):
        return jsonify({'error': 'You cannot modify a role with a higher rank.'}), 403

    data = request.json
    if not data:
        return jsonify({"error": "No data provided."}), 400

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        cursor.execute("SELECT id, is_system_role FROM roles WHERE id = %s", (role_id,))
        role = cursor.fetchone()
        if not role:
            return jsonify({"error": "Role not found."}), 404

        updates = []
        params = []

        if 'name' in data:
            if not check_permission(request.user_id, 'role.edit_name'):
                return jsonify({'error': 'Insufficient permissions to modify role name', 'node': 'role.edit_name'}), 403
            updates.append("name = %s")
            params.append(data['name'])

        if 'description' in data:
            if not check_permission(request.user_id, 'role.edit_description'):
                return jsonify({'error': 'Insufficient permissions to modify role description', 'node': 'role.edit_description'}), 403
            updates.append("description = %s")
            params.append(data['description'])

        if 'priority' in data:
            if not check_permission(request.user_id, 'role.edit_priority'):
                return jsonify({'error': 'Insufficient permissions to modify role priority', 'node': 'role.edit_priority'}), 403
            updates.append("description = %s")
            params.append(data['description'])

        if updates:
            params.append(role_id)
            query = f"UPDATE roles SET {', '.join(updates)} WHERE id = %s"
            cursor.execute(query, tuple(params))

        if 'permissions' in data and isinstance(data['permissions'], list):
            if not check_permission(request.user_id, 'role.edit_permissions'):
                return jsonify({'error': 'Insufficient permissions to modify role permissions', 'node': 'role.edit_permissions'}), 403
            cursor.execute("DELETE FROM role_permissions WHERE role_id = %s", (role_id,))

            if data['permissions']:
                perm_values = [(role_id, p_id) for p_id in data['permissions']]
                cursor.executemany(
                    "INSERT INTO role_permissions (role_id, permission_id) VALUES (%s, %s)",
                    perm_values
                )
        log_audit(action='ROLE_UPDATE', details={'role_id': role_id, 'updates': list(data.keys())})
        conn.commit()
        return jsonify({"message": "Role updated successfully."}), 200

    except mysql.connector.IntegrityError as e:
        conn.rollback()
        if e.errno == 1062:
            return jsonify({'error': 'Role name already exists.'}), 400
        return jsonify({'error': str(e)}), 500
    finally:
        cursor.close()


@roles_bp.route('/api/roles/<int:role_id>', methods=['DELETE'])
@require_jwt
def delete_role(role_id):
    if not check_permission(request.user_id, 'role.delete'):
        return jsonify({'error': 'Insufficient permissions to delete role', 'node': 'role.delete'}), 403

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    if not check_hierarchy(request.user_id, role_id):
        return jsonify({'error': 'You cannot delete a role with a higher rank.'}), 403

    try:
        cursor.execute("SELECT name, is_system_role FROM roles WHERE id = %s", (role_id,))
        role = cursor.fetchone()

        if not role:
            return jsonify({"error": "Role not found."}), 404

        if role['is_system_role']:
            return jsonify({"error": "Cannot delete a System Role.", }), 403

        cursor.execute("SELECT COUNT(*) as count FROM users WHERE role_id = %s", (role_id,))
        user_count = cursor.fetchone()['count']

        if user_count > 0:
            return jsonify({"error": "There are users assigned to this role."}), 409

        cursor.execute("DELETE FROM roles WHERE id = %s", (role_id,))
        log_audit(action='ROLE_DELETE', details={"name": role['name']})
        conn.commit()

        return jsonify({"message": "Role deleted successfully."}), 200
    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


@roles_bp.route('/api/permissions', methods=['GET'])
@require_jwt
def list_permissions():
    conn = get_db()
    cursor = conn.cursor(dictionary=True)
    try:
        # Group them by category so the UI can make sections (e.g. "User Mgmt", "Orders")
        cursor.execute("SELECT id, identifier, description, category FROM permissions ORDER BY category, identifier")
        perms = cursor.fetchall()
        return jsonify(perms), 200
    finally:
        cursor.close()


# Just register to users for simplicity
@users_bp.route('/api/logs', methods=['GET'])
@require_jwt
def view_logs():
    if not check_permission(request.user_id, 'security.audit'):
        return jsonify({'error': 'Insufficient permissions', 'node': 'security.audit'}), 403
    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        # Filters (Optional)
        user_filter = request.args.get('user_id')
        action_filter = request.args.get('action')
        limit = request.args.get('limit', 100, type=int)

        query = "SELECT l.id, l.user_id, u.display_name, u.email_mask, l.action, l.ip_address, l.user_agent, l.created_at, l.details FROM user_audit_logs l LEFT JOIN users u ON l.user_id = u.id WHERE 1 = 1"
        params = []

        if user_filter:
            query += " AND l.user_id = %s"
            params.append(user_filter)

        if action_filter:
            query += " AND l.action = %s"
            params.append(action_filter)

        query += " ORDER BY l.created_at DESC LIMIT %s"
        params.append(limit)

        cursor.execute(query, tuple(params))
        logs = cursor.fetchall()

        for log in logs:
            if isinstance(log['details'], str):
                try:
                    log['details'] = json.loads(log['details'])
                except JSONDecodeError:
                    pass
                except UnicodeDecodeError:
                    pass

        return jsonify(logs), 200

    finally:
        cursor.close()


## Permissions and Access Control

# Am I authenticated
@users_bp.route('/api/users/verify', methods=['POST'])
@require_jwt
def check_auth():
    # Will now do silent verification to update perms and force logout if user is gone
    # Will also refresh automatically if the user has <2 hours left on token
    role = request.user_role
    user_id = request.user_id
    conn = get_db()
    cursor = conn.cursor()

    try:
        cursor.execute("SELECT r.name, u.status FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = %s", (user_id,))
        result = cursor.fetchone()
        if not result:
            resp = make_response(jsonify({"action": "LOGOUT", "message": "The account you were logged in to has been deleted."}))
            resp.delete_cookie('auth_token')
            return resp, 401

        db_role, db_status = result
        if db_status != 'active':
            resp = make_response(jsonify({"action": "LOGOUT", "message": "The account you were logged in to has been suspended."}))
            resp.delete_cookie('auth_token')
            return resp, 401
        refresh = 0
        # 1 for role change - require refresh
        # 2 for time extension - no refresh
        if role != db_role:
            refresh = 1

        now_utc = datetime.datetime.now(datetime.UTC).timestamp()
        time_left = request.exp - now_utc
        if time_left < (2 * 60 * 60):
            if refresh == 0:
                refresh = 2

        if refresh:
            new_token = generate_token(user_id, db_role, remember_me=False)
            resp = make_response(jsonify({
                "action": "REFRESH",
                "require_reload": (refresh == 1),
                "new_role": db_role,
                "message": "Session updated"
            }))
            resp.set_cookie('auth_token', new_token, httponly=True, secure=False)
            return resp

        return jsonify({"action": "OK"}), 200
    finally:
        cursor.close()


# Get List of User Permissions
@users_bp.route('/api/users/permissions', methods=['GET'])
@require_jwt
def get_loggedin_user_permissions():
    conn = get_db()
    cursor = conn.cursor(dictionary=True)
    user_id = request.user_id

    try:
        query = "SELECT DISTINCT p.identifier FROM permissions p JOIN users u ON u.id = %s LEFT JOIN role_permissions rp ON rp.permission_id = p.id AND rp.role_id = u.role_id LEFT JOIN user_permissions up ON up.permission_id = p.id AND up.user_id = u.id WHERE up.is_granted = 1 OR (rp.role_id IS NOT NULL AND (up.is_granted IS NULL OR up.is_granted != 0))"
        cursor.execute(query, (user_id,))
        rows = cursor.fetchall()

        permissions = [row["identifier"] for row in rows]
        
        cursor.execute("SELECT r.priority FROM users u JOIN roles r ON u.role_id = r.id WHERE u.id = %s", (user_id,))
        priority_result = cursor.fetchone()
        role_priority = priority_result['priority'] if priority_result else 0
        
        return jsonify({"permissions": permissions, "role_priority": role_priority}), 200
    finally:
        cursor.close()
