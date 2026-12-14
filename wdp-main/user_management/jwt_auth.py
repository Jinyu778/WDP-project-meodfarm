from functools import wraps
from flask import request, jsonify, current_app, redirect, url_for, abort, make_response
import jwt

JWT_SECRET_KEY = "TQ5ZqKfQDsbh2DR6WQQ6NynP9XDP33X1M2Zcmw8A"


def require_jwt(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        token = None

        if 'auth_token' in request.cookies:
            token = request.cookies.get('auth_token')

        if not token:
            abort(401)

        try:
            data = jwt.decode(token, JWT_SECRET_KEY, algorithms=["HS256"])
            request.user_id = data['user_id']
            request.user_role = data['role']
            request.exp = data['exp']
        except jwt.ExpiredSignatureError:
            resp = make_response(jsonify({'error': 'Session expired. Please log in again.'}))
            resp.delete_cookie('auth_token')
            return resp, 401
        except jwt.InvalidTokenError:
            resp = make_response(jsonify({'error': 'Invalid token.'}))
            resp.delete_cookie('auth_token')
            return resp, 401

        return f(*args, **kwargs)

    return decorated


def goaway_loggedin_users(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        token = request.cookies.get('auth_token')

        if token:
            try:
                jwt.decode(token, JWT_SECRET_KEY, algorithms=["HS256"])
                return redirect('/')
            except (jwt.ExpiredSignatureError, jwt.InvalidTokenError):
                pass

        return f(*args, **kwargs)

    return decorated
