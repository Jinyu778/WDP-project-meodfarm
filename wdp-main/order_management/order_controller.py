from datetime import datetime, date
from decimal import Decimal

from flask import Blueprint, render_template, request, jsonify, abort, g
from user_management.jwt_auth import require_jwt
from user_management.user_controller import get_db, check_permission

orders_bp = Blueprint("orders", __name__, url_prefix="")

def _json_safe(rows):
    """Convert Decimal → float and datetime → ISO string for jsonify."""
    def _conv(v):
        if isinstance(v, Decimal):
            return float(v)
        if isinstance(v, (datetime, date)):
            return v.isoformat()
        return v

    if rows is None:
        return None
    if isinstance(rows, dict):
        return {k: _conv(v) for k, v in rows.items()}
    if isinstance(rows, list):
        return [{k: _conv(v) for k, v in r.items()} for r in rows]
    return rows


@orders_bp.route("/orders/buyer", methods=["GET"])
@require_jwt
def buyer_order():
    g.section = "My Orders"
    g.permission_node = "order.view_own"
    if not check_permission(request.user_id, 'order.view_own'):
        abort(401)

    role = request.user_role
    buyer_id = request.user_id

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

        
    cursor.execute("""
        SELECT gb.groupbuy_id, gb.title, gb.status, gb.start_datetime
        FROM groupbuys gb
        JOIN groupbuy_members gm ON gb.groupbuy_id = gm.groupbuy_id
        WHERE gm.member_id = %s
        ORDER BY gb.start_datetime DESC
    """, (buyer_id,))
    groupbuys = cursor.fetchall()

    cursor.execute("""
        SELECT go.order_id, go.groupbuy_id, go.quantity, go.price,
               go.order_status, go.order_datetime,
               p.name  AS product_name,
               gb.title AS groupbuy_title,
               (go.quantity * go.price) AS total_price
        FROM groupbuy_orders go
             JOIN products  p  ON go.product_id  = p.id
             JOIN groupbuys gb ON go.groupbuy_id = gb.groupbuy_id
        WHERE go.member_id = %s
        ORDER BY go.order_datetime DESC
    """, (buyer_id,))
    orders = cursor.fetchall()

    cursor.close()

    return render_template(
        "orders/buyer_order.html",
        orders=orders,
        groupbuys=groupbuys,
        role=role,
        active_page="buyer",
    )


@orders_bp.route("/api/orders/<int:order_id>", methods=["GET"])
@require_jwt
def get_order_detail(order_id):
    if not check_permission(request.user_id, 'order.view_own'):
        abort(401)

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    cursor.execute("""
        SELECT go.order_id, go.groupbuy_id, go.member_id,
               go.quantity, go.price, go.order_status, go.order_datetime,
               go.product_id,
               p.name  AS product_name,
               gb.title AS groupbuy_title,
               (go.quantity * go.price) AS total_price
        FROM groupbuy_orders go
             JOIN products  p  ON go.product_id  = p.id
             JOIN groupbuys gb ON go.groupbuy_id = gb.groupbuy_id
        WHERE go.order_id = %s
    """, (order_id,))
    item = cursor.fetchone()
    cursor.close()

    if not item:
        return jsonify({"error": "Order not found"}), 404
    if item['member_id'] != request.user_id:
        if not (check_permission(request.user_id, 'order.view_all')
                or check_permission(request.user_id, 'order.view_leader')):
            abort(401)

    return jsonify(_json_safe(item))


@orders_bp.route("/api/orders/<int:order_id>", methods=["PUT"])
@require_jwt
def update_order(order_id):
    if not check_permission(request.user_id, 'order.create'):
        abort(401)

    data = request.get_json(silent=True)
    if not data:
        return jsonify({"error": "Request body is required"}), 400

    quantity = data.get('quantity')
    if quantity is None:
        return jsonify({"error": "Quantity is required"}), 400

    try:
        quantity = int(quantity)
    except (ValueError, TypeError):
        return jsonify({"error": "Quantity must be a whole number"}), 400

    if quantity < 1:
        return jsonify({"error": "Quantity must be at least 1"}), 400
    if quantity > 9999:
        return jsonify({"error": "Quantity cannot exceed 9999"}), 400

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        cursor.execute(
            "SELECT * FROM groupbuy_orders WHERE order_id = %s", (order_id,)
        )
        order = cursor.fetchone()
        if not order:
            return jsonify({"error": "Order not found"}), 404
        if order['member_id'] != request.user_id:
            return jsonify({"error": "You can only edit your own orders"}), 403
        if order['order_status'] != 'Incompleted':
            return jsonify({"error": "Only pending orders can be edited"}), 400
        cursor.execute(
            "SELECT status FROM groupbuys WHERE groupbuy_id = %s",
            (order['groupbuy_id'],),
        )
        gb = cursor.fetchone()
        if not gb or gb['status'] != 'Active':
            return jsonify({"error": "Groupbuy is no longer active"}), 400
        cursor.execute(
            "SELECT max_quantity_per_buyer FROM groupbuy_products "
            "WHERE groupbuy_id = %s AND product_id = %s",
            (order['groupbuy_id'], order['product_id']),
        )
        gp = cursor.fetchone()
        if gp and gp['max_quantity_per_buyer'] and gp['max_quantity_per_buyer'] > 0:
            cursor.execute(
                "SELECT COALESCE(SUM(quantity), 0) AS already "
                "FROM groupbuy_orders "
                "WHERE groupbuy_id = %s AND member_id = %s AND product_id = %s "
                "AND order_id != %s",
                (order['groupbuy_id'], request.user_id, order['product_id'], order_id),
            )
            already = cursor.fetchone()['already']
            if already + quantity > gp['max_quantity_per_buyer']:
                return jsonify({
                    "error": f"Max {gp['max_quantity_per_buyer']} per buyer "
                             f"(other orders total {already})"
                }), 400
        qty_diff = quantity - order['quantity']
        if qty_diff > 0:
            cursor.execute(
                "SELECT available_stock FROM products WHERE id = %s",
                (order['product_id'],),
            )
            prod = cursor.fetchone()
            if prod['available_stock'] < qty_diff:
                return jsonify({
                    "error": f"Insufficient stock (available: {prod['available_stock']})"
                }), 400

        cursor.execute(
            "UPDATE groupbuy_orders SET quantity = %s WHERE order_id = %s",
            (quantity, order_id),
        )
        cursor.execute(
            "UPDATE products SET available_stock = available_stock - %s WHERE id = %s",
            (qty_diff, order['product_id']),
        )
        conn.commit()

    finally:
        cursor.close()

    return jsonify({"message": "Order updated successfully"})

@orders_bp.route("/api/orders/<int:order_id>", methods=["DELETE"])
@require_jwt
def delete_order(order_id):
    has_create = check_permission(request.user_id, 'order.create')
    has_delete = check_permission(request.user_id, 'order.delete')
    if not (has_create or has_delete):
        abort(401)

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        cursor.execute(
            "SELECT * FROM groupbuy_orders WHERE order_id = %s", (order_id,)
        )
        order = cursor.fetchone()
        if not order:
            return jsonify({"error": "Order not found"}), 404

        if order['member_id'] != request.user_id and not has_delete:
            return jsonify({"error": "You can only cancel your own orders"}), 403

        if order['order_status'] != 'Incompleted':
            return jsonify({"error": "Only pending orders can be cancelled"}), 400
        cursor.execute(
            "UPDATE products SET available_stock = available_stock + %s WHERE id = %s",
            (order['quantity'], order['product_id']),
        )
        cursor.execute(
            "DELETE FROM groupbuy_orders WHERE order_id = %s", (order_id,)
        )
        conn.commit()

    finally:
        cursor.close()

    return jsonify({"message": "Order cancelled successfully"})

@orders_bp.route("/orders/leader")
@require_jwt
def leader_order():
    g.section = "Groupbuy Orders"
    g.permission_node = "order.view_leader"
    if not check_permission(request.user_id, 'order.view_leader'):
        abort(401)

    role = request.user_role
    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    cursor.execute("""
        SELECT gb.groupbuy_id, gb.title, gb.status, gb.start_datetime
        FROM groupbuys gb
        WHERE gb.leader_id = %s
        ORDER BY gb.start_datetime DESC
    """, (request.user_id,))
    groupbuys = cursor.fetchall()

    cursor.execute("""
        SELECT go.order_id, go.groupbuy_id, go.quantity, go.price,
               go.order_status,
               p.name  AS product_name,
               u.display_name AS member_name,
               (go.quantity * go.price) AS total_price
        FROM groupbuy_orders go
             JOIN products  p  ON go.product_id  = p.id
             JOIN groupbuys gb ON go.groupbuy_id = gb.groupbuy_id
             JOIN users     u  ON go.member_id   = u.id
        WHERE gb.leader_id = %s
        ORDER BY go.groupbuy_id, go.order_id
    """, (request.user_id,))
    orders = cursor.fetchall()

    cursor.close()

    return render_template(
        "orders/leader_order.html",
        role=role,
        active_page="leader",
        groupbuys=groupbuys,
        orders=orders,
    )

@orders_bp.route("/orders/staff")
@require_jwt
def staff_order():
    g.section = "All Orders (Staff)"
    g.permission_node = "order.view_all"
    if not check_permission(request.user_id, 'order.view_all'):
        abort(401)

    role = request.user_role
    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    cursor.execute("""
        SELECT gb.groupbuy_id, gb.title, gb.status,
               u.display_name AS leader_name
        FROM groupbuys gb
             JOIN users u ON gb.leader_id = u.id
        ORDER BY gb.start_datetime DESC
    """)
    groupbuys = cursor.fetchall()

    cursor.close()

    return render_template(
        "orders/staff_order.html",
        role=role,
        active_page="staff",
        groupbuys=groupbuys,
    )


@orders_bp.route("/api/staff-orders/<int:groupbuy_id>")
@require_jwt
def get_staff_order_detail(groupbuy_id):
    if not check_permission(request.user_id, 'order.view_all'):
        abort(401)

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    cursor.execute("""
        SELECT go.order_id,
               p.name  AS product_name,
               go.quantity,
               go.price,
               go.order_status,
               u.display_name AS member_name,
               (go.quantity * go.price) AS line_total
        FROM groupbuy_orders go
             JOIN products p ON go.product_id = p.id
             JOIN users    u ON go.member_id  = u.id
        WHERE go.groupbuy_id = %s
        ORDER BY go.order_id
    """, (groupbuy_id,))
    orders = cursor.fetchall()
    cursor.close()

    return jsonify(_json_safe(orders))
