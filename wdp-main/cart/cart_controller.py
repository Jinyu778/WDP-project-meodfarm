from flask import Blueprint, request, jsonify, render_template, abort, g, redirect, Response
from datetime import datetime
import base64
from user_management.jwt_auth import require_jwt
from user_management.user_controller import get_db, check_permission, log_audit

cart_bp = Blueprint("cart", __name__, url_prefix="/cart")


@cart_bp.route('/join', methods=['GET'])
@require_jwt
def join_groupbuy_page():
    """Render the join groupbuy page. Accepts optional ?code= query param."""
    g.section = "Join Groupbuy"
    g.permission_node = "groupbuy.join"
    if not check_permission(request.user_id, 'groupbuy.join'):
        abort(401)
    prefill_code = request.args.get('code', '').strip().upper()
    return render_template('cart/join_groupbuy.html', prefill_code=prefill_code)


@cart_bp.route('/join/<share_link>', methods=['GET'])
@require_jwt
def join_groupbuy_direct(share_link):
    """Handle direct share links: redirect to join page with code pre-filled."""
    g.section = "Join Groupbuy"
    g.permission_node = "groupbuy.join"
    if not check_permission(request.user_id, 'groupbuy.join'):
        abort(401)

    code = share_link.strip().upper()
    return redirect(f'/cart/join?code={code}')


@cart_bp.route('/groupbuys/<int:groupbuy_id>', methods=['GET'])
@require_jwt
def groupbuy_view(groupbuy_id):
    """View groupbuy products and add items to cart."""
    g.section = "Groupbuy Products"
    g.permission_node = "groupbuy.view_detail"
    if not check_permission(request.user_id, 'groupbuy.view_detail'):
        abort(401)

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        user_id = request.user_id
        cursor.execute("""
            SELECT member_id FROM groupbuy_members
            WHERE groupbuy_id = %s AND member_id = %s
        """, (groupbuy_id, user_id))
        if not cursor.fetchone():
            g.body_message = "You must be a member of this groupbuy to view its products."
            abort(403)
        cursor.execute("""
            SELECT g.groupbuy_id, g.title, g.description, g.status,
                   g.start_datetime, g.end_datetime,
                   g.minimum_spend_type, g.minimum_spend_value,
                   g.discount_base, g.ai_adjustment_flag,
                   gm_leader.member_nickname AS leader_name
            FROM groupbuys g
            LEFT JOIN groupbuy_members gm_leader
                ON g.groupbuy_id = gm_leader.groupbuy_id AND gm_leader.can_be_kicked = FALSE
            WHERE g.groupbuy_id = %s
        """, (groupbuy_id,))
        groupbuy = cursor.fetchone()

        if not groupbuy:
            abort(404)
        cursor.execute("""
            SELECT gp.groupbuy_product_id,
                   p.id AS product_id,
                   p.name, p.description, p.unit,
                   COALESCE(gp.price_override, p.base_price) AS price,
                   p.available_stock,
                   gp.max_quantity_per_buyer,
                   gp.total_product_limit
            FROM groupbuy_products gp
            JOIN products p ON gp.product_id = p.id
            WHERE gp.groupbuy_id = %s AND p.visible = TRUE
            ORDER BY p.name
        """, (groupbuy_id,))
        products = cursor.fetchall()
        for product in products:
            product['price'] = float(product['price'])
            if product['available_stock'] <= 0:
                product['stock_status'] = 'out'
            elif product['available_stock'] <= 10:
                product['stock_status'] = 'low'
            else:
                product['stock_status'] = 'ok'
            cursor.execute(
                "SELECT COUNT(*) AS cnt FROM product_images WHERE product_id = %s",
                (product['product_id'],))
            product['has_image'] = cursor.fetchone()['cnt'] > 0
        groupbuy_data = {
            'id': groupbuy['groupbuy_id'],
            'title': groupbuy['title'],
            'description': groupbuy['description'] or '',
            'status': groupbuy['status'],
            'start_datetime': groupbuy['start_datetime'],
            'end_datetime': groupbuy['end_datetime'],
            'minimum_spend_type': groupbuy['minimum_spend_type'] or 'none',
            'minimum_spend_value': float(groupbuy['minimum_spend_value'] or 0),
            'discount_base': float(groupbuy['discount_base'] or 0),
            'ai_adjustment_flag': groupbuy['ai_adjustment_flag'],
        }

        return render_template('cart/groupbuy_view.html',
                               groupbuy=groupbuy_data,
                               leader_name=groupbuy['leader_name'] or 'Unknown',
                               products=products)
    finally:
        cursor.close()


@cart_bp.route('/summary/<int:groupbuy_id>', methods=['GET'])
@require_jwt
def cart_summary(groupbuy_id):
    """Render the cart summary / checkout page."""
    g.section = "Cart Summary"
    g.permission_node = "groupbuy.join"
    if not check_permission(request.user_id, 'groupbuy.join'):
        abort(401)

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        user_id = request.user_id
        cursor.execute("""
            SELECT member_id FROM groupbuy_members
            WHERE groupbuy_id = %s AND member_id = %s
        """, (groupbuy_id, user_id))
        if not cursor.fetchone():
            g.body_message = "You must be a member of this groupbuy to view your cart."
            abort(403)
        cursor.execute("""
            SELECT g.title,
                   g.minimum_spend_type,
                   g.minimum_spend_value,
                   g.status,
                   gm_leader.member_nickname AS leader_name
            FROM groupbuys g
            LEFT JOIN groupbuy_members gm_leader
                ON g.groupbuy_id = gm_leader.groupbuy_id AND gm_leader.can_be_kicked = FALSE
            WHERE g.groupbuy_id = %s
        """, (groupbuy_id,))
        groupbuy = cursor.fetchone()

        if not groupbuy:
            abort(404)

        return render_template('cart/cart_summary.html',
                               groupbuy_id=groupbuy_id,
                               groupbuy_name=groupbuy['title'],
                               groupbuy_status=groupbuy['status'],
                               leader_name=groupbuy['leader_name'] or 'Unknown',
                               minimum_spend_type=groupbuy['minimum_spend_type'] or 'none',
                               minimum_spend_value=float(groupbuy['minimum_spend_value'] or 0))
    finally:
        cursor.close()

@cart_bp.route('/api/products/<int:product_id>/image', methods=['GET'])
@require_jwt
def get_product_image(product_id):
    """Serve the first image for a product (stored as LONGBLOB)."""
    conn = get_db()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute("""
            SELECT image FROM product_images
            WHERE product_id = %s ORDER BY sort_order ASC LIMIT 1
        """, (product_id,))
        row = cursor.fetchone()
        if not row:
            abort(404)
        return Response(row['image'], mimetype='image/png',
                        headers={'Cache-Control': 'public, max-age=3600'})
    finally:
        cursor.close()

@cart_bp.route('/api/validate-code', methods=['POST'])
@require_jwt
def validate_groupbuy_code():
    """Validate a groupbuy code without joining."""
    if not check_permission(request.user_id, 'groupbuy.join'):
        abort(401)
    
    data = request.get_json()
    if not data:
        return jsonify({'error': 'Invalid request body'}), 400
    
    code = (data.get('code') or '').strip().upper()
    if not code or len(code) < 4 or len(code) > 36:
        return jsonify({'error': 'Invalid groupbuy code'}), 400
    
    conn = get_db()
    cursor = conn.cursor(dictionary=True)
    
    try:
        cursor.execute("""
            SELECT groupbuy_id AS id, title, start_datetime, end_datetime, status
            FROM groupbuys
            WHERE share_link = %s OR RIGHT(share_link, %s) = %s
        """, (code, len(code), code))
        groupbuy = cursor.fetchone()
        
        if not groupbuy:
            return jsonify({'valid': False, 'error': 'Groupbuy code not found'}), 404
        
        if groupbuy['status'] != 'Active':
            return jsonify({'valid': False, 'error': 'This groupbuy is not currently active'}), 400
        
        now = datetime.now()
        if now < groupbuy['start_datetime']:
            return jsonify({'valid': False, 'error': 'This groupbuy has not started yet'}), 400
        if now > groupbuy['end_datetime']:
            return jsonify({'valid': False, 'error': 'This groupbuy has ended'}), 400
        
        user_id = request.user_id
        cursor.execute("""
            SELECT member_id FROM groupbuy_members
            WHERE groupbuy_id = %s AND member_id = %s
        """, (groupbuy['id'], user_id))
        
        already_member = cursor.fetchone() is not None
        
        return jsonify({
            'valid': True,
            'groupbuy_title': groupbuy['title'],
            'groupbuy_id': groupbuy['id'],
            'already_member': already_member
        }), 200
        
    except Exception as err:
        return jsonify({'valid': False, 'error': str(err)}), 500
    finally:
        cursor.close()


@cart_bp.route('/api/join', methods=['POST'])
@require_jwt
def join_groupbuy():
    """Join a groupbuy using a share link code."""
    if not check_permission(request.user_id, 'groupbuy.join'):
        abort(401)

    data = request.get_json()
    if not data:
        return jsonify({'error': 'Invalid request body'}), 400

    code = (data.get('code') or '').strip().upper()
    nickname = (data.get('nickname') or '').strip()
    
    if not code or len(code) < 4 or len(code) > 36:
        return jsonify({'error': 'Invalid groupbuy code'}), 400
    
    if not nickname or len(nickname) < 1 or len(nickname) > 100:
        return jsonify({'error': 'Nickname must be between 1 and 100 characters'}), 400

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        cursor.execute("""
            SELECT groupbuy_id AS id, title, start_datetime, end_datetime, status
            FROM groupbuys
            WHERE share_link = %s OR RIGHT(share_link, %s) = %s
        """, (code, len(code), code))
        groupbuy = cursor.fetchone()

        if not groupbuy:
            return jsonify({'error': 'Groupbuy code not found'}), 404

        if groupbuy['status'] != 'Active':
            return jsonify({'error': 'This groupbuy is not currently active'}), 400

        now = datetime.now()
        if now < groupbuy['start_datetime']:
            return jsonify({'error': 'This groupbuy has not started yet'}), 400
        if now > groupbuy['end_datetime']:
            return jsonify({'error': 'This groupbuy has ended'}), 400

        user_id = request.user_id
        groupbuy_id = groupbuy['id']
        cursor.execute("""
            SELECT member_id FROM groupbuy_members
            WHERE groupbuy_id = %s AND member_id = %s
        """, (groupbuy_id, user_id))

        if cursor.fetchone():
            return jsonify({
                'success': True,
                'message': 'You are already a member of this groupbuy',
                'groupbuy_id': groupbuy_id
            }), 200
        
        cursor.execute("""
            INSERT INTO groupbuy_members (member_id, member_nickname, groupbuy_id, can_be_kicked)
            VALUES (%s, %s, %s, TRUE)
        """, (user_id, nickname, groupbuy_id))
        cursor.execute("""
            INSERT INTO groupbuy_progress (groupbuy_id, current_member_count)
            VALUES (%s, 1)
            ON DUPLICATE KEY UPDATE current_member_count = current_member_count + 1
        """, (groupbuy_id,))

        log_audit(action='GROUPBUY_JOIN', details={
            'groupbuy_id': groupbuy_id,
            'groupbuy_title': groupbuy['title'],
            'nickname': nickname
        })
        conn.commit()

        return jsonify({
            'success': True,
            'message': f'Successfully joined {groupbuy["title"]}',
            'groupbuy_id': groupbuy_id
        }), 200

    except Exception as err:
        conn.rollback()
        return jsonify({'error': str(err)}), 500
    finally:
        cursor.close()


@cart_bp.route('/api/add', methods=['POST'])
@require_jwt
def add_to_cart():
    """Add an item to the cart (creates an unconfirmed groupbuy_order)."""
    if not check_permission(request.user_id, 'order.create'):
        abort(401)

    data = request.get_json()
    if not data:
        return jsonify({'error': 'Invalid request body'}), 400

    groupbuy_id = data.get('groupbuy_id')
    product_id = data.get('product_id')
    quantity = data.get('quantity', 1)

    if not groupbuy_id or not product_id:
        return jsonify({'error': 'groupbuy_id and product_id are required'}), 400

    try:
        quantity = int(quantity)
    except (ValueError, TypeError):
        return jsonify({'error': 'Quantity must be a whole number'}), 400

    if quantity <= 0:
        return jsonify({'error': 'Quantity must be greater than 0'}), 400
    if quantity > 9999:
        return jsonify({'error': 'Quantity cannot exceed 9999'}), 400

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        user_id = request.user_id
        cursor.execute("""
            SELECT status, end_datetime FROM groupbuys WHERE groupbuy_id = %s
        """, (groupbuy_id,))
        gb = cursor.fetchone()
        if not gb:
            return jsonify({'error': 'Groupbuy not found'}), 404
        if gb['status'] != 'Active':
            return jsonify({'error': 'This groupbuy is not active'}), 400
        if datetime.now() > gb['end_datetime']:
            return jsonify({'error': 'This groupbuy has ended'}), 400
        cursor.execute("""
            SELECT member_id FROM groupbuy_members
            WHERE groupbuy_id = %s AND member_id = %s
        """, (groupbuy_id, user_id))
        member = cursor.fetchone()
        if not member:
            return jsonify({'error': 'You must join this groupbuy first'}), 403

        member_id = member['member_id']
        cursor.execute("""
            SELECT p.available_stock,
                   COALESCE(gp.price_override, p.base_price) AS price,
                   gp.max_quantity_per_buyer
            FROM products p
            JOIN groupbuy_products gp ON p.id = gp.product_id
            WHERE p.id = %s AND gp.groupbuy_id = %s
        """, (product_id, groupbuy_id))
        product = cursor.fetchone()

        if not product:
            return jsonify({'error': 'Product not found in this groupbuy'}), 404
        cursor.execute("""
            SELECT order_id, quantity FROM groupbuy_orders
            WHERE groupbuy_id = %s AND member_id = %s AND product_id = %s
              AND confirmed_flag = FALSE
        """, (groupbuy_id, member_id, product_id))
        existing_order = cursor.fetchone()

        total_requested = quantity
        if existing_order:
            total_requested += existing_order['quantity']
        if product['max_quantity_per_buyer'] and product['max_quantity_per_buyer'] > 0:
            if total_requested > product['max_quantity_per_buyer']:
                already = existing_order['quantity'] if existing_order else 0
                return jsonify({
                    'error': f'Maximum {product["max_quantity_per_buyer"]} units per buyer '
                             f'(you already have {already} in cart)'
                }), 400
        if product['available_stock'] < quantity:
            return jsonify({
                'error': f'Only {product["available_stock"]} units available'
            }), 400

        if existing_order:
            cursor.execute("""
                UPDATE groupbuy_orders SET quantity = %s, price = %s
                WHERE order_id = %s
            """, (total_requested, product['price'], existing_order['order_id']))
        else:
            cursor.execute("""
                INSERT INTO groupbuy_orders
                    (groupbuy_id, member_id, product_id, quantity, price, confirmed_flag)
                VALUES (%s, %s, %s, %s, %s, FALSE)
            """, (groupbuy_id, member_id, product_id, quantity, product['price']))
        cursor.execute("""
            UPDATE products SET available_stock = available_stock - %s WHERE id = %s
        """, (quantity, product_id))
        cursor.execute("""
            INSERT INTO inventory_movements
                (product_id, changed_qty, reason, reference_type, reference_info, movement_user_id)
            VALUES (%s, %s, 'reserved', 'order', %s, %s)
        """, (product_id, -quantity, f'Cart add: groupbuy {groupbuy_id}', user_id))

        conn.commit()

        return jsonify({
            'success': True,
            'message': 'Item added to cart'
        }), 200

    except Exception as err:
        conn.rollback()
        return jsonify({'error': str(err)}), 500
    finally:
        cursor.close()


@cart_bp.route('/api/cart', methods=['GET'])
@require_jwt
def get_cart():
    """Get all cart items (unconfirmed orders) for a groupbuy."""
    if not check_permission(request.user_id, 'order.view_own'):
        abort(401)

    groupbuy_id = request.args.get('groupbuy_id')
    if not groupbuy_id:
        return jsonify({'error': 'groupbuy_id is required'}), 400

    try:
        groupbuy_id = int(groupbuy_id)
    except (ValueError, TypeError):
        return jsonify({'error': 'Invalid groupbuy_id'}), 400

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        user_id = request.user_id
        cursor.execute("""
            SELECT member_id FROM groupbuy_members
            WHERE groupbuy_id = %s AND member_id = %s
        """, (groupbuy_id, user_id))
        member = cursor.fetchone()

        if not member:
            return jsonify({'items': []}), 200

        member_id = member['member_id']
        cursor.execute("""
            SELECT o.order_id AS id,
                   o.product_id,
                   p.name,
                   p.unit,
                   o.price,
                   o.quantity,
                   gp.max_quantity_per_buyer AS max_quantity,
                   p.available_stock
            FROM groupbuy_orders o
            JOIN products p ON o.product_id = p.id
            JOIN groupbuy_products gp
                ON p.id = gp.product_id AND gp.groupbuy_id = o.groupbuy_id
            WHERE o.groupbuy_id = %s
              AND o.member_id = %s
              AND o.confirmed_flag = FALSE
            ORDER BY o.order_datetime DESC
        """, (groupbuy_id, member_id))

        items = cursor.fetchall()
        for item in items:
            item['price'] = float(item['price'])
            if item['max_quantity'] is None or item['max_quantity'] == 0:
                item['max_quantity'] = 9999
            cursor.execute(
                "SELECT COUNT(*) AS cnt FROM product_images WHERE product_id = %s",
                (item['product_id'],))
            item['has_image'] = cursor.fetchone()['cnt'] > 0

        return jsonify({'items': items}), 200

    finally:
        cursor.close()


@cart_bp.route('/api/update/<int:item_id>', methods=['PUT'])
@require_jwt
def update_cart_item(item_id):
    """Update quantity of a cart item."""
    if not check_permission(request.user_id, 'order.create'):
        abort(401)

    data = request.get_json()
    if not data:
        return jsonify({'error': 'Invalid request body'}), 400

    new_quantity = data.get('quantity')
    if new_quantity is None:
        return jsonify({'error': 'Quantity is required'}), 400

    try:
        new_quantity = int(new_quantity)
    except (ValueError, TypeError):
        return jsonify({'error': 'Quantity must be a whole number'}), 400

    if new_quantity < 1:
        return jsonify({'error': 'Quantity must be at least 1'}), 400
    if new_quantity > 9999:
        return jsonify({'error': 'Quantity cannot exceed 9999'}), 400

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        user_id = request.user_id
        cursor.execute("""
            SELECT o.order_id, o.quantity, o.product_id, o.price, o.groupbuy_id,
                   gp.max_quantity_per_buyer
            FROM groupbuy_orders o
            JOIN groupbuy_products gp
                ON o.product_id = gp.product_id AND o.groupbuy_id = gp.groupbuy_id
            WHERE o.order_id = %s
              AND o.member_id = %s
              AND o.confirmed_flag = FALSE
        """, (item_id, user_id))
        order = cursor.fetchone()

        if not order:
            return jsonify({'error': 'Cart item not found'}), 404

        old_quantity = order['quantity']
        quantity_diff = new_quantity - old_quantity
        if order['max_quantity_per_buyer'] and order['max_quantity_per_buyer'] > 0:
            if new_quantity > order['max_quantity_per_buyer']:
                return jsonify({
                    'error': f'Maximum {order["max_quantity_per_buyer"]} units allowed'
                }), 400
        if quantity_diff > 0:
            cursor.execute(
                "SELECT available_stock FROM products WHERE id = %s",
                (order['product_id'],))
            product = cursor.fetchone()
            if product['available_stock'] < quantity_diff:
                return jsonify({
                    'error': f'Only {product["available_stock"]} more units available'
                }), 400
        cursor.execute(
            "UPDATE groupbuy_orders SET quantity = %s WHERE order_id = %s",
            (new_quantity, item_id))
        cursor.execute(
            "UPDATE products SET available_stock = available_stock - %s WHERE id = %s",
            (quantity_diff, order['product_id']))
        if quantity_diff != 0:
            reason = 'reserved' if quantity_diff > 0 else 'cancelled'
            cursor.execute("""
                INSERT INTO inventory_movements
                    (product_id, changed_qty, reason, reference_type, reference_info, movement_user_id)
                VALUES (%s, %s, %s, 'order', %s, %s)
            """, (order['product_id'], -quantity_diff, reason,
                  f'Cart update: order {item_id}', user_id))

        conn.commit()
        return jsonify({'success': True, 'message': 'Quantity updated'}), 200

    except Exception as err:
        conn.rollback()
        return jsonify({'error': str(err)}), 500
    finally:
        cursor.close()


@cart_bp.route('/api/remove/<int:item_id>', methods=['DELETE'])
@require_jwt
def remove_cart_item(item_id):
    """Remove an item from the cart and return reserved stock."""
    if not check_permission(request.user_id, 'order.create'):
        abort(401)

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        user_id = request.user_id
        cursor.execute("""
            SELECT o.order_id, o.quantity, o.product_id
            FROM groupbuy_orders o
            WHERE o.order_id = %s
              AND o.member_id = %s
              AND o.confirmed_flag = FALSE
        """, (item_id, user_id))
        order = cursor.fetchone()

        if not order:
            return jsonify({'error': 'Cart item not found'}), 404
        cursor.execute(
            "UPDATE products SET available_stock = available_stock + %s WHERE id = %s",
            (order['quantity'], order['product_id']))
        cursor.execute("""
            INSERT INTO inventory_movements
                (product_id, changed_qty, reason, reference_type, reference_info, movement_user_id)
            VALUES (%s, %s, 'cancelled', 'order', %s, %s)
        """, (order['product_id'], order['quantity'],
              f'Removed from cart: order {item_id}', user_id))
        cursor.execute("DELETE FROM groupbuy_orders WHERE order_id = %s", (item_id,))

        conn.commit()
        return jsonify({'success': True, 'message': 'Item removed from cart'}), 200

    except Exception as err:
        conn.rollback()
        return jsonify({'error': str(err)}), 500
    finally:
        cursor.close()


@cart_bp.route('/api/clear', methods=['DELETE'])
@require_jwt
def clear_cart():
    """Clear all items from the cart for a specific groupbuy."""
    if not check_permission(request.user_id, 'order.create'):
        abort(401)

    data = request.get_json() or {}
    groupbuy_id = data.get('groupbuy_id')

    if not groupbuy_id:
        return jsonify({'error': 'groupbuy_id is required'}), 400

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        user_id = request.user_id
        cursor.execute("""
            SELECT member_id FROM groupbuy_members
            WHERE groupbuy_id = %s AND member_id = %s
        """, (groupbuy_id, user_id))
        member = cursor.fetchone()

        if not member:
            return jsonify({'success': True, 'message': 'No cart to clear'}), 200

        member_id = member['member_id']
        cursor.execute("""
            SELECT order_id, product_id, quantity FROM groupbuy_orders
            WHERE groupbuy_id = %s AND member_id = %s AND confirmed_flag = FALSE
        """, (groupbuy_id, member_id))
        orders = cursor.fetchall()

        for order in orders:
            cursor.execute(
                "UPDATE products SET available_stock = available_stock + %s WHERE id = %s",
                (order['quantity'], order['product_id']))

            cursor.execute("""
                INSERT INTO inventory_movements
                    (product_id, changed_qty, reason, reference_type, reference_info, movement_user_id)
                VALUES (%s, %s, 'cancelled', 'order', %s, %s)
            """, (order['product_id'], order['quantity'],
                  f'Cart cleared: order {order["order_id"]}', user_id))
        cursor.execute("""
            DELETE FROM groupbuy_orders
            WHERE groupbuy_id = %s AND member_id = %s AND confirmed_flag = FALSE
        """, (groupbuy_id, member_id))

        conn.commit()
        return jsonify({'success': True, 'message': 'Cart cleared'}), 200

    except Exception as err:
        conn.rollback()
        return jsonify({'error': str(err)}), 500
    finally:
        cursor.close()


@cart_bp.route('/api/checkout', methods=['POST'])
@require_jwt
def checkout():
    """Checkout: confirm all unconfirmed cart items as submitted orders."""
    if not check_permission(request.user_id, 'order.create'):
        abort(401)

    data = request.get_json()
    if not data:
        return jsonify({'error': 'Invalid request body'}), 400

    groupbuy_id = data.get('groupbuy_id')
    if not groupbuy_id:
        return jsonify({'error': 'groupbuy_id is required'}), 400

    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    try:
        user_id = request.user_id
        cursor.execute("""
            SELECT status, minimum_spend_type, minimum_spend_value, end_datetime
            FROM groupbuys WHERE groupbuy_id = %s
        """, (groupbuy_id,))
        groupbuy = cursor.fetchone()

        if not groupbuy:
            return jsonify({'error': 'Groupbuy not found'}), 404
        if groupbuy['status'] != 'Active':
            return jsonify({'error': 'This groupbuy is not active'}), 400
        if datetime.now() > groupbuy['end_datetime']:
            return jsonify({'error': 'This groupbuy has ended'}), 400
        cursor.execute("""
            SELECT member_id FROM groupbuy_members
            WHERE groupbuy_id = %s AND member_id = %s
        """, (groupbuy_id, user_id))
        member = cursor.fetchone()

        if not member:
            return jsonify({'error': 'You are not a member of this groupbuy'}), 403

        member_id = member['member_id']
        cursor.execute("""
            SELECT order_id, quantity, price, product_id FROM groupbuy_orders
            WHERE groupbuy_id = %s AND member_id = %s AND confirmed_flag = FALSE
        """, (groupbuy_id, member_id))
        orders = cursor.fetchall()

        if not orders:
            return jsonify({'error': 'Your cart is empty'}), 400
        cart_total = sum(float(o['price']) * o['quantity'] for o in orders)
        total_quantity = sum(o['quantity'] for o in orders)
        if groupbuy['minimum_spend_type'] == 'spend':
            min_val = float(groupbuy['minimum_spend_value'] or 0)
            if min_val > 0 and cart_total < min_val:
                return jsonify({
                    'error': f'Minimum spend of ${min_val:.2f} not met (current: ${cart_total:.2f})'
                }), 400

        elif groupbuy['minimum_spend_type'] == 'quantity':
            min_val = int(groupbuy['minimum_spend_value'] or 0)
            if min_val > 0 and total_quantity < min_val:
                return jsonify({
                    'error': f'Minimum {min_val} items required (current: {total_quantity})'
                }), 400
        cursor.execute("""
            UPDATE groupbuy_orders
            SET confirmed_flag = TRUE
            WHERE groupbuy_id = %s AND member_id = %s AND confirmed_flag = FALSE
        """, (groupbuy_id, member_id))
        for order in orders:
            cursor.execute("""
                INSERT INTO inventory_movements
                    (product_id, changed_qty, reason, reference_type, reference_info, movement_user_id)
                VALUES (%s, %s, 'completed', 'order', %s, %s)
            """, (order['product_id'], 0,
                  f'Order confirmed: order {order["order_id"]}', user_id))
        cursor.execute("""
            INSERT INTO groupbuy_progress (groupbuy_id, current_spend_total)
            VALUES (%s, %s)
            ON DUPLICATE KEY UPDATE current_spend_total = current_spend_total + VALUES(current_spend_total)
        """, (groupbuy_id, cart_total))

        conn.commit()

        return jsonify({
            'success': True,
            'message': 'Order placed successfully!',
            'total': cart_total,
            'item_count': len(orders)
        }), 200

    except Exception as err:
        conn.rollback()
        return jsonify({'error': str(err)}), 500
    finally:
        cursor.close()
