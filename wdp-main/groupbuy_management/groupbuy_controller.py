from flask import Blueprint, request, jsonify, render_template, abort, url_for, g
from datetime import datetime
import uuid
from user_management.jwt_auth import require_jwt
from user_management.user_controller import get_db, check_permission

groupbuys_bp = Blueprint("groupbuys", __name__)


def is_groupbuy_leader(user_id, groupbuy_id):
    """Check if the user is the leader of the specified groupbuy"""
    conn = get_db()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute("SELECT leader_id FROM groupbuys WHERE groupbuy_id = %s", (groupbuy_id,))
        result = cursor.fetchone()
        if result and result['leader_id'] == user_id:
            return True
        return False
    finally:
        cursor.close()


def is_groupbuy_member(user_id, groupbuy_id):
    """Check if the user is a member of the specified groupbuy"""
    conn = get_db()
    cursor = conn.cursor(dictionary=True)
    try:
        cursor.execute(
            "SELECT member_id FROM groupbuy_members WHERE groupbuy_id = %s AND member_id = %s",
            (groupbuy_id, user_id)
        )
        return cursor.fetchone() is not None
    finally:
        cursor.close()


def can_manage_groupbuy(user_id, groupbuy_id):
    """Check if user can manage the groupbuy (is leader OR has admin permission)"""
    if check_permission(user_id, 'groupbuy.manage'):
        return True
    return is_groupbuy_leader(user_id, groupbuy_id)


# ─── Page Routes ────────────────────────────────────────────────────────────

@groupbuys_bp.route('/groupbuys/staff', methods=["GET"])
@require_jwt
def all_groupbuys():
    g.section = 'Groupbuys List'
    g.permission_node = 'groupbuy.view_list'
    if not check_permission(request.user_id, 'groupbuy.view_list'):
        abort(401)
    return render_template('groupbuys/index.html', active_tab='all')


@groupbuys_bp.route('/groupbuys/my', methods=["GET"])
@require_jwt
def user_groupbuys():
    g.section = 'My Groupbuys'
    g.permission_node = 'groupbuy.view_own'
    if not check_permission(request.user_id, 'groupbuy.view_own'):
        abort(401)
    return render_template('groupbuys/index.html', active_tab='my')


@groupbuys_bp.route('/groupbuys/create', methods=["GET"])
@require_jwt
def create_groupbuy_page():
    g.section = 'Create Groupbuy'
    g.permission_node = 'groupbuy.create'
    if not check_permission(request.user_id, 'groupbuy.create'):
        abort(401)
    return render_template('groupbuys/create.html', active_tab='create')


# ─── API: List Groupbuys ────────────────────────────────────────────────────

@groupbuys_bp.route("/api/groupbuys", methods=["GET"])
@require_jwt
def api_get_all_groupbuys():
    if not check_permission(request.user_id, 'groupbuy.view_list'):
        return jsonify({"error": "You do not have permission to view groupbuys"}), 403

    try:
        conn = get_db()
        cursor = conn.cursor(dictionary=True)

        query = """
            SELECT g.*,
                   gm_leader.member_nickname AS leader_name,
                   (SELECT COUNT(*) FROM groupbuy_members gm2
                    WHERE gm2.groupbuy_id = g.groupbuy_id) AS current_member_count,
                   COALESCE(gp.current_spend_total, 0) AS total_spend
            FROM groupbuys g
            INNER JOIN groupbuy_members gm_leader
                ON g.groupbuy_id = gm_leader.groupbuy_id AND gm_leader.can_be_kicked = FALSE
            LEFT JOIN groupbuy_progress gp
                ON g.groupbuy_id = gp.groupbuy_id
            ORDER BY g.start_datetime DESC
        """
        cursor.execute(query)
        groupbuys = cursor.fetchall()

        for gb in groupbuys:
            gb['total_spend'] = float(gb['total_spend'] or 0)

        return jsonify({"data": groupbuys}), 200

    except Exception as e:
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


@groupbuys_bp.route("/api/groupbuys/my", methods=["GET"])
@require_jwt
def api_get_user_groupbuys():
    user_id = request.user_id
    if not check_permission(user_id, 'groupbuy.view_own'):
        abort(401)

    try:
        conn = get_db()
        cursor = conn.cursor(dictionary=True)

        query = """
            SELECT g.*,
                   gm_leader.member_nickname AS leader_name,
                   (SELECT COUNT(*) FROM groupbuy_members gm_count
                    WHERE gm_count.groupbuy_id = g.groupbuy_id) AS current_member_count,
                   COALESCE(gp.current_spend_total, 0) AS total_spend
            FROM groupbuys g
            INNER JOIN groupbuy_members gm_leader
                ON g.groupbuy_id = gm_leader.groupbuy_id AND gm_leader.can_be_kicked = FALSE
            INNER JOIN groupbuy_members gm_user
                ON g.groupbuy_id = gm_user.groupbuy_id
            LEFT JOIN groupbuy_progress gp
                ON g.groupbuy_id = gp.groupbuy_id
            WHERE gm_user.member_id = %s
            ORDER BY g.start_datetime DESC
        """
        cursor.execute(query, (user_id,))
        groupbuys = cursor.fetchall()

        for gb in groupbuys:
            gb['is_leader'] = (gb['leader_id'] == user_id)
            gb['total_spend'] = float(gb['total_spend'] or 0)

        return jsonify({"data": groupbuys if groupbuys else []}), 200

    except Exception as e:
        return jsonify({"error": str(e)}), 500
    finally:
        if cursor:
            cursor.close()


# ─── API: Single Groupbuy ───────────────────────────────────────────────────

@groupbuys_bp.route("/api/groupbuys/<int:groupbuy_id>", methods=["GET"])
@require_jwt
def api_get_groupbuy(groupbuy_id):
    user_id = request.user_id
    if not check_permission(request.user_id, 'groupbuy.view_detail'):
        abort(401)

    # Allow if user is a member, the leader, or has view permission
    has_perm = check_permission(user_id, 'groupbuy.view_detail') or check_permission(user_id, 'groupbuy.view_list')
    is_member = is_groupbuy_member(user_id, groupbuy_id)

    if not has_perm and not is_member:
        return jsonify({"error": "You do not have permission to view this groupbuy"}), 403

    try:
        conn = get_db()
        cursor = conn.cursor(dictionary=True)

        query = """
            SELECT g.*,
                   gm_leader.member_nickname AS leader_name,
                   (SELECT COUNT(*) FROM groupbuy_members gm_count
                    WHERE gm_count.groupbuy_id = g.groupbuy_id) AS current_member_count,
                   COALESCE(gp.current_spend_total, 0) AS total_spend
            FROM groupbuys g
            INNER JOIN groupbuy_members gm_leader
                ON g.groupbuy_id = gm_leader.groupbuy_id AND gm_leader.can_be_kicked = FALSE
            LEFT JOIN groupbuy_progress gp
                ON g.groupbuy_id = gp.groupbuy_id
            WHERE g.groupbuy_id = %s
        """
        cursor.execute(query, (groupbuy_id,))
        groupbuy = cursor.fetchone()

        if not groupbuy:
            return jsonify({"error": "Groupbuy not found"}), 404

        groupbuy['is_leader'] = (groupbuy['leader_id'] == user_id)
        groupbuy['is_member'] = is_member
        groupbuy['total_spend'] = float(groupbuy['total_spend'] or 0)

        return jsonify({"data": groupbuy}), 200

    except Exception as e:
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


# ─── API: Create Groupbuy ───────────────────────────────────────────────────

@groupbuys_bp.route('/api/groupbuys', methods=["POST"])
@require_jwt
def api_create_groupbuy():
    if not check_permission(request.user_id, 'groupbuy.create'):
        abort(401)

    data = request.get_json()
    if not data:
        return jsonify({"error": "Invalid JSON payload"}), 400

    title = data.get("title")
    leader_name = data.get("leader_name")
    start_datetime = data.get("start_datetime")
    end_datetime = data.get("end_datetime")

    if not all([title, leader_name, start_datetime, end_datetime]):
        return jsonify({"error": "Missing required fields: title, leader_name, start_datetime, end_datetime"}), 400

    generated_share_link = str(uuid.uuid4())[:8].upper()

    try:
        conn = get_db()
        cursor = conn.cursor()

        leader_id = data.get("leader_id", request.user_id)

        cursor.execute("""
            INSERT INTO groupbuys
                (title, description, created_by_user_id, leader_id, share_link,
                 start_datetime, end_datetime, minimum_group_size,
                 minimum_spend_type, minimum_spend_value,
                 discount_base, status)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """, (
            title,
            data.get("description", ""),
            request.user_id,
            leader_id,
            generated_share_link,
            start_datetime,
            end_datetime,
            data.get("minimum_group_size", 10),
            data.get("minimum_spend_type", "none"),
            data.get("minimum_spend_value", 0),
            data.get("discount_base", 0),
            'Active'
        ))
        new_id = cursor.lastrowid

        # Add the leader as the first member (can_be_kicked = FALSE)
        cursor.execute("""
            INSERT INTO groupbuy_members (groupbuy_id, member_id, member_nickname, can_be_kicked)
            VALUES (%s, %s, %s, %s)
        """, (new_id, leader_id, leader_name, False))

        # Initialize progress tracking
        cursor.execute("""
            INSERT INTO groupbuy_progress (groupbuy_id, current_member_count, current_spend_total)
            VALUES (%s, 1, 0)
            ON DUPLICATE KEY UPDATE current_member_count = 1
        """, (new_id,))

        conn.commit()

        return jsonify({
            "groupbuy_id": new_id,
            "message": "Groupbuy created successfully!",
            "redirect_url": url_for('groupbuys.user_groupbuys')
        }), 201

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


# ─── API: Update Groupbuy ───────────────────────────────────────────────────

@groupbuys_bp.route("/api/groupbuys/<int:groupbuy_id>", methods=["PUT"])
@require_jwt
def api_update_groupbuy(groupbuy_id):
    user_id = request.user_id
    if not check_permission(user_id, 'groupbuy.manage'):
        abort(401)

    is_leader = is_groupbuy_leader(user_id, groupbuy_id)
    has_manage_perm = check_permission(user_id, 'groupbuy.manage')

    if not is_leader and not has_manage_perm:
        return jsonify({"error": "You do not have permission to edit this groupbuy"}), 403

    data = request.get_json()

    try:
        conn = get_db()
        cursor = conn.cursor()

        update_fields = []
        values = []

        # Fields that LEADERS can edit
        leader_allowed = ['title', 'description', 'end_datetime']

        # Fields that ONLY Admin/Staff can edit
        admin_only = [
            'status', 'discount_base', 'start_datetime',
            'minimum_spend_type', 'minimum_spend_value',
            'minimum_group_size'
        ]

        # Process leader-allowed fields
        for field in leader_allowed:
            if field in data:
                update_fields.append(f"{field} = %s")
                values.append(data[field])

        # Process admin-only fields (only if user has manage permission)
        if has_manage_perm:
            for field in admin_only:
                if field in data:
                    if field == 'minimum_group_size':
                        min_size = max(10, min(100, int(data[field])))
                        update_fields.append(f"{field} = %s")
                        values.append(min_size)
                    else:
                        update_fields.append(f"{field} = %s")
                        values.append(data[field])

        if not update_fields:
            return jsonify({"error": "No valid fields to update"}), 400

        # Verify groupbuy exists
        check_query = "SELECT groupbuy_id FROM groupbuys WHERE groupbuy_id = %s"
        cursor.execute(check_query, (groupbuy_id,))
        if cursor.fetchone() is None:
            return jsonify({"error": "Groupbuy not found"}), 404

        values.append(groupbuy_id)
        query = f"UPDATE groupbuys SET {', '.join(update_fields)} WHERE groupbuy_id = %s"

        cursor.execute(query, tuple(values))
        conn.commit()

        if cursor.rowcount == 0:
            return jsonify({"message": "No changes needed."}), 200

        return jsonify({"message": "Groupbuy updated successfully"}), 200

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


# ─── API: Delete Groupbuy ───────────────────────────────────────────────────

@groupbuys_bp.route("/api/groupbuys/<int:groupbuy_id>", methods=["DELETE"])
@require_jwt
def api_delete_groupbuy(groupbuy_id):
    if not check_permission(request.user_id, 'groupbuy.manage'):
        return jsonify({"error": "You do not have permission to delete groupbuys"}), 403

    try:
        conn = get_db()
        cursor = conn.cursor()

        # Verify it exists first
        cursor.execute("SELECT groupbuy_id FROM groupbuys WHERE groupbuy_id = %s", (groupbuy_id,))
        if not cursor.fetchone():
            return jsonify({"error": "Groupbuy not found"}), 404

        # Return reserved stock for unconfirmed orders before deleting
        cursor.execute("""
            SELECT product_id, quantity FROM groupbuy_orders
            WHERE groupbuy_id = %s AND confirmed_flag = FALSE
        """, (groupbuy_id,))
        unconfirmed = cursor.fetchall()
        for row in unconfirmed:
            cursor.execute(
                "UPDATE products SET available_stock = available_stock + %s WHERE id = %s",
                (row[1], row[0])
            )

        # Temporarily disable FK checks to allow cascade delete
        cursor.execute("SET FOREIGN_KEY_CHECKS = 0")
        cursor.execute("DELETE FROM groupbuy_orders WHERE groupbuy_id = %s", (groupbuy_id,))
        cursor.execute("DELETE FROM groupbuy_products WHERE groupbuy_id = %s", (groupbuy_id,))
        cursor.execute("DELETE FROM groupbuy_members WHERE groupbuy_id = %s", (groupbuy_id,))
        cursor.execute("DELETE FROM groupbuy_progress WHERE groupbuy_id = %s", (groupbuy_id,))
        cursor.execute("DELETE FROM groupbuys WHERE groupbuy_id = %s", (groupbuy_id,))
        cursor.execute("SET FOREIGN_KEY_CHECKS = 1")

        conn.commit()
        return jsonify({"message": "Groupbuy deleted successfully"}), 200

    except Exception as e:
        cursor.execute("SET FOREIGN_KEY_CHECKS = 1")
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


# ─── API: Members ────────────────────────────────────────────────────────────

@groupbuys_bp.route("/api/groupbuys/<int:groupbuy_id>/members", methods=["GET"])
@require_jwt
def api_get_groupbuy_members(groupbuy_id):
    user_id = request.user_id
    if not check_permission(user_id, 'groupbuy.member.read'):
        abort(401)

    if not check_permission(user_id, 'groupbuy.member.read') and not is_groupbuy_leader(user_id, groupbuy_id):
        return jsonify({"error": "You do not have permission to view groupbuy members"}), 403

    try:
        conn = get_db()
        cursor = conn.cursor(dictionary=True)
        cursor.execute("SELECT * FROM groupbuy_members WHERE groupbuy_id = %s", (groupbuy_id,))
        members = cursor.fetchall()

        return jsonify({"data": members}), 200

    except Exception as e:
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


@groupbuys_bp.route("/api/groupbuys/<int:groupbuy_id>/members/<int:member_id>", methods=["DELETE"])
@require_jwt
def api_remove_groupbuy_member(groupbuy_id, member_id):
    user_id = request.user_id
    if not check_permission(user_id, 'groupbuy.member.manage'):
        abort(401)

    if not check_permission(user_id, 'groupbuy.member.manage') and not is_groupbuy_leader(user_id, groupbuy_id):
        return jsonify({"error": "You do not have permission to manage groupbuy members"}), 403

    try:
        conn = get_db()
        cursor = conn.cursor(dictionary=True)

        cursor.execute(
            "SELECT can_be_kicked FROM groupbuy_members WHERE groupbuy_id = %s AND member_id = %s",
            (groupbuy_id, member_id)
        )
        member = cursor.fetchone()

        if not member:
            return jsonify({"error": "Member not found"}), 404

        if not member['can_be_kicked']:
            return jsonify({"error": "Cannot remove the leader from the groupbuy"}), 403

        # Return reserved stock for this member's unconfirmed orders
        cursor.execute("""
            SELECT order_id, product_id, quantity FROM groupbuy_orders
            WHERE groupbuy_id = %s AND member_id = %s AND confirmed_flag = FALSE
        """, (groupbuy_id, member_id))
        orders = cursor.fetchall()
        for order in orders:
            cursor.execute(
                "UPDATE products SET available_stock = available_stock + %s WHERE id = %s",
                (order['quantity'], order['product_id'])
            )

        # Delete their unconfirmed orders
        cursor.execute("""
            DELETE FROM groupbuy_orders
            WHERE groupbuy_id = %s AND member_id = %s AND confirmed_flag = FALSE
        """, (groupbuy_id, member_id))

        # Remove the member
        cursor.execute(
            "DELETE FROM groupbuy_members WHERE groupbuy_id = %s AND member_id = %s",
            (groupbuy_id, member_id)
        )

        conn.commit()
        return jsonify({"message": "Member removed successfully"}), 200

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


# ─── API: Finalize Preview ───────────────────────────────────────────────

@groupbuys_bp.route("/api/groupbuys/<int:groupbuy_id>/finalize-preview", methods=["GET"])
@require_jwt
def api_finalize_preview(groupbuy_id):
    """Get a summary of all orders before finalizing"""
    user_id = request.user_id

    if not check_permission(user_id, 'groupbuy.finalize') and not is_groupbuy_leader(user_id, groupbuy_id):
        return jsonify({"error": "You do not have permission to finalize this groupbuy"}), 403

    try:
        conn = get_db()
        cursor = conn.cursor(dictionary=True)

        # Get groupbuy info
        cursor.execute("""
            SELECT g.groupbuy_id, g.title, g.status, g.discount_base,
                   (SELECT COUNT(*) FROM groupbuy_members WHERE groupbuy_id = g.groupbuy_id) AS member_count
            FROM groupbuys g WHERE g.groupbuy_id = %s
        """, (groupbuy_id,))
        groupbuy = cursor.fetchone()

        if not groupbuy:
            return jsonify({"error": "Groupbuy not found"}), 404

        if groupbuy['status'] == 'Finalised':
            return jsonify({"error": "Groupbuy is already finalized"}), 400

        if groupbuy['status'] == 'Cancelled':
            return jsonify({"error": "Cannot finalize a cancelled groupbuy"}), 400

        # Get all orders grouped by member
        cursor.execute("""
            SELECT gm.member_nickname,
                   go.member_id,
                   go.order_id,
                   p.name AS product_name,
                   go.quantity,
                   go.price,
                   (go.quantity * go.price) AS line_total,
                   go.confirmed_flag
            FROM groupbuy_orders go
            JOIN groupbuy_members gm ON go.member_id = gm.member_id AND go.groupbuy_id = gm.groupbuy_id
            JOIN products p ON go.product_id = p.id
            WHERE go.groupbuy_id = %s
            ORDER BY gm.member_nickname, p.name
        """, (groupbuy_id,))
        orders = cursor.fetchall()

        # Build per-member summary
        members_summary = {}
        grand_total = 0
        total_items = 0

        for order in orders:
            mid = order['member_id']
            if mid not in members_summary:
                members_summary[mid] = {
                    'member_nickname': order['member_nickname'],
                    'items': [],
                    'subtotal': 0,
                    'item_count': 0
                }
            line_total = float(order['line_total'])
            members_summary[mid]['items'].append({
                'product_name': order['product_name'],
                'quantity': order['quantity'],
                'price': float(order['price']),
                'line_total': line_total,
                'confirmed': order['confirmed_flag']
            })
            members_summary[mid]['subtotal'] += line_total
            members_summary[mid]['item_count'] += order['quantity']
            grand_total += line_total
            total_items += order['quantity']

        return jsonify({
            "data": {
                "groupbuy": {
                    "title": groupbuy['title'],
                    "member_count": groupbuy['member_count'],
                    "discount_base": float(groupbuy['discount_base'] or 0)
                },
                "members": list(members_summary.values()),
                "grand_total": grand_total,
                "total_items": total_items,
                "total_orders": len(orders)
            }
        }), 200

    except Exception as e:
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


# ─── API: Finalize ──────────────────────────────────────────────────────────

@groupbuys_bp.route("/api/groupbuys/<int:groupbuy_id>/finalize", methods=["POST"])
@require_jwt
def api_finalize_groupbuy(groupbuy_id):
    """Finalize a groupbuy - only leader or admin/staff can do this"""
    user_id = request.user_id

    if not check_permission(user_id, 'groupbuy.finalize') and not is_groupbuy_leader(user_id, groupbuy_id):
        return jsonify({"error": "You do not have permission to finalize this groupbuy"}), 403

    try:
        conn = get_db()
        cursor = conn.cursor(dictionary=True)

        cursor.execute("SELECT status FROM groupbuys WHERE groupbuy_id = %s", (groupbuy_id,))
        groupbuy = cursor.fetchone()

        if not groupbuy:
            return jsonify({"error": "Groupbuy not found"}), 404

        if groupbuy['status'] == 'Finalised':
            return jsonify({"error": "Groupbuy is already finalized"}), 400

        if groupbuy['status'] == 'Cancelled':
            return jsonify({"error": "Cannot finalize a cancelled groupbuy"}), 400

        # Update groupbuy status to Finalised
        cursor.execute("UPDATE groupbuys SET status = 'Finalised' WHERE groupbuy_id = %s", (groupbuy_id,))

        # Confirm all pending orders
        cursor.execute("""
            UPDATE groupbuy_orders
            SET confirmed_flag = TRUE, order_status = 'Completed'
            WHERE groupbuy_id = %s
        """, (groupbuy_id,))

        orders_confirmed = cursor.rowcount

        conn.commit()

        return jsonify({
            "message": "Groupbuy finalized successfully",
            "orders_confirmed": orders_confirmed
        }), 200

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


# ─── API: Products in Groupbuy ──────────────────────────────────────────────

@groupbuys_bp.route("/api/groupbuys/<int:groupbuy_id>/products", methods=["GET"])
@require_jwt
def api_get_groupbuy_products(groupbuy_id):
    """Get all products in a groupbuy"""
    user_id = request.user_id

    # Allow members or anyone with view permission
    if not check_permission(user_id, 'groupbuy.view_detail') and not is_groupbuy_member(user_id, groupbuy_id):
        return jsonify({"error": "You do not have permission to view groupbuy products"}), 403

    try:
        conn = get_db()
        cursor = conn.cursor(dictionary=True)
        cursor.execute("""
            SELECT gp.groupbuy_product_id, gp.product_id, p.name, p.sku,
                   p.base_price, gp.price_override,
                   COALESCE(gp.price_override, p.base_price) AS final_price,
                   gp.max_quantity_per_buyer, gp.total_product_limit,
                   p.available_stock, p.visible
            FROM groupbuy_products gp
            JOIN products p ON gp.product_id = p.id
            WHERE gp.groupbuy_id = %s
            ORDER BY p.name
        """, (groupbuy_id,))
        products = cursor.fetchall()

        return jsonify({"data": products}), 200

    except Exception as e:
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


@groupbuys_bp.route("/api/groupbuys/<int:groupbuy_id>/products", methods=["POST"])
@require_jwt
def api_add_product_to_groupbuy(groupbuy_id):
    """Add a product to a groupbuy"""
    if not check_permission(request.user_id, 'groupbuy.manage'):
        return jsonify({"error": "You do not have permission to add products to groupbuys"}), 403

    data = request.get_json()
    if not data:
        return jsonify({"error": "Invalid JSON payload"}), 400

    product_id = data.get("product_id")
    if not product_id:
        return jsonify({"error": "product_id is required"}), 400

    price_override = data.get("price_override")
    max_quantity_per_buyer = data.get("max_quantity_per_buyer")
    total_product_limit = data.get("total_product_limit")

    try:
        conn = get_db()
        cursor = conn.cursor(dictionary=True)

        cursor.execute("SELECT id, visible FROM products WHERE id = %s", (product_id,))
        product = cursor.fetchone()
        if not product:
            return jsonify({"error": "Product not found"}), 404
        if not product['visible']:
            return jsonify({"error": "Cannot add invisible product to groupbuy"}), 400

        cursor.execute("SELECT groupbuy_id FROM groupbuys WHERE groupbuy_id = %s", (groupbuy_id,))
        if not cursor.fetchone():
            return jsonify({"error": "Groupbuy not found"}), 404

        cursor.execute("""
            SELECT groupbuy_product_id FROM groupbuy_products
            WHERE groupbuy_id = %s AND product_id = %s
        """, (groupbuy_id, product_id))
        if cursor.fetchone():
            return jsonify({"error": "Product already in this groupbuy"}), 400

        cursor.execute("""
            INSERT INTO groupbuy_products
            (groupbuy_id, product_id, price_override, max_quantity_per_buyer, total_product_limit)
            VALUES (%s, %s, %s, %s, %s)
        """, (groupbuy_id, product_id, price_override, max_quantity_per_buyer, total_product_limit))

        conn.commit()
        return jsonify({"ok": True, "groupbuy_product_id": cursor.lastrowid}), 201

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


@groupbuys_bp.route("/api/groupbuys/<int:groupbuy_id>/products/<int:groupbuy_product_id>", methods=["PUT"])
@require_jwt
def api_update_groupbuy_product(groupbuy_id, groupbuy_product_id):
    """Update product settings in a groupbuy"""
    if not check_permission(request.user_id, 'groupbuy.manage'):
        return jsonify({"error": "You do not have permission to update groupbuy products"}), 403

    data = request.get_json()
    if not data:
        return jsonify({"error": "Invalid JSON payload"}), 400

    try:
        conn = get_db()
        cursor = conn.cursor()

        cursor.execute("""
            SELECT groupbuy_product_id FROM groupbuy_products
            WHERE groupbuy_product_id = %s AND groupbuy_id = %s
        """, (groupbuy_product_id, groupbuy_id))
        if not cursor.fetchone():
            return jsonify({"error": "Product not found in this groupbuy"}), 404

        update_fields = []
        values = []

        if "price_override" in data:
            update_fields.append("price_override = %s")
            values.append(data["price_override"])

        if "max_quantity_per_buyer" in data:
            update_fields.append("max_quantity_per_buyer = %s")
            values.append(data["max_quantity_per_buyer"])

        if "total_product_limit" in data:
            update_fields.append("total_product_limit = %s")
            values.append(data["total_product_limit"])

        if not update_fields:
            return jsonify({"error": "No valid fields to update"}), 400

        values.append(groupbuy_product_id)
        query = f"UPDATE groupbuy_products SET {', '.join(update_fields)} WHERE groupbuy_product_id = %s"

        cursor.execute(query, tuple(values))
        conn.commit()

        return jsonify({"ok": True}), 200

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()


@groupbuys_bp.route("/api/groupbuys/<int:groupbuy_id>/products/<int:groupbuy_product_id>", methods=["DELETE"])
@require_jwt
def api_remove_product_from_groupbuy(groupbuy_id, groupbuy_product_id):
    """Remove a product from a groupbuy"""
    if not check_permission(request.user_id, 'groupbuy.manage'):
        return jsonify({"error": "You do not have permission to remove products from groupbuys"}), 403

    try:
        conn = get_db()
        cursor = conn.cursor(dictionary=True)

        cursor.execute("""
            SELECT gp.product_id FROM groupbuy_products gp
            WHERE gp.groupbuy_product_id = %s AND gp.groupbuy_id = %s
        """, (groupbuy_product_id, groupbuy_id))
        gp = cursor.fetchone()

        if not gp:
            return jsonify({"error": "Product not found in this groupbuy"}), 404

        cursor.execute("""
            SELECT COUNT(*) as order_count FROM groupbuy_orders
            WHERE groupbuy_id = %s AND product_id = %s
        """, (groupbuy_id, gp['product_id']))
        result = cursor.fetchone()

        if result['order_count'] > 0:
            return jsonify({
                "error": "Cannot remove product with existing orders. Cancel orders first."
            }), 400

        cursor.execute("""
            DELETE FROM groupbuy_products
            WHERE groupbuy_product_id = %s AND groupbuy_id = %s
        """, (groupbuy_product_id, groupbuy_id))

        conn.commit()
        return jsonify({"ok": True}), 200

    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 500
    finally:
        cursor.close()