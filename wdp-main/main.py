import jwt
from flask import Flask, g, render_template, redirect, request
from user_management.user_controller import users_bp, roles_bp, check_permission
from product_management.product_controller import products_bp
from groupbuy_management.groupbuy_controller import groupbuys_bp
from order_management.order_controller import orders_bp
from cart.cart_controller import cart_bp
from user_management.jwt_auth import JWT_SECRET_KEY

app = Flask(__name__)

app.register_blueprint(users_bp)
app.register_blueprint(roles_bp)
app.register_blueprint(products_bp)
app.register_blueprint(groupbuys_bp)
app.register_blueprint(orders_bp)
app.register_blueprint(cart_bp)


@app.route('/')
def index():
    token = request.cookies.get('auth_token')
    if not token:
        return redirect('/auth')

    try:
        data = jwt.decode(token, JWT_SECRET_KEY, algorithms=["HS256"])
        user_id = data['user_id']
        if check_permission(user_id, 'groupbuy.view_list'):
            return redirect('/groupbuys/staff')
        else:
            return redirect('/groupbuys/my')
            
    except (jwt.ExpiredSignatureError, jwt.InvalidTokenError):
        return redirect('/auth')


@app.route('/join/<share_link>')
def join_redirect(share_link):
    return redirect(f'/cart/join/{share_link}')


@app.errorhandler(401)
def unauthorized(error):
    section = getattr(g, "section", "Login Required")
    permission_node = getattr(g, "permission_node", None)
    return render_template("401.html", section=section, permission_node=permission_node), 401


@app.errorhandler(403)
def forbidden(error):
    section = getattr(g, "section", "Permission Denied")
    body_message = getattr(g, "body_message", None)
    return render_template("403.html", section=section, header_message="Forbidden", body_message=body_message), 403


@app.teardown_request
def request_cleanup(exception=None):
    db = g.pop('db', None)
    if db is not None:
        db.close()



if __name__ == '__main__':
    app.run(debug=True)
