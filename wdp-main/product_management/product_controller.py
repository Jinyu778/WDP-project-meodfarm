import base64, json
from flask import Blueprint, request, jsonify, render_template, abort, g
from user_management.jwt_auth import require_jwt
from user_management.user_controller import get_db, check_permission

products_bp = Blueprint("products", __name__)

ALLOWED_MIME = {"image/png", "image/jpeg", "image/webp"}
MAX_IMG_BYTES = 5 * 1024 * 1024  # 5 MB
def log_movement(cur, product_id, qty, reason, user_id, ref_type='manual', ref_info=None):
    cur.execute("""
        INSERT INTO inventory_movements 
        (product_id, changed_qty, reason, reference_type, reference_info, movement_user_id)
        VALUES (%s, %s, %s, %s, %s, %s)
    """, (product_id, qty, reason, ref_type, ref_info, user_id))

@products_bp.route("/products", methods=["GET"])
@require_jwt
def products_page():
    g.section = "Products"
    if not check_permission(request.user_id, 'products.view_list'):
        abort(401)
    return render_template("products/products.html")

@products_bp.route("/product-categories", methods=["GET"])
@require_jwt
def categories_page():
    g.section = "Products"
    if not check_permission(request.user_id, 'products.categories.view_list'):
        abort(401)
    return render_template("products/product_categories.html")

@products_bp.route("/api/product-categories", methods=["GET"])
@require_jwt
def list_categories():
    if not check_permission(request.user_id, 'products.categories.view_list'):
        abort(401)
    conn = get_db()
    cur = conn.cursor(dictionary=True)
    try:
        if request.args.get("all") == "1":
            cur.execute("SELECT id, name, description, is_active, created_at FROM product_categories ORDER BY name")
        else:
            cur.execute("SELECT id, name, description, is_active FROM product_categories WHERE is_active = TRUE ORDER BY name")
        return jsonify(cur.fetchall())
    finally:
        cur.close()

@products_bp.route("/api/product-categories", methods=["POST"])
@require_jwt
def create_category():
    if not check_permission(request.user_id, 'products.categories.create'):
        abort(401)
    data = request.get_json(force=True)

    name = (data.get("name") or "").strip()
    description = (data.get("description") or "").strip()
    is_active = bool(data.get("is_active", True))

    errors = []
    if not name:            errors.append("Category name is required.")
    elif len(name) > 80:    errors.append("Category name cannot exceed 80 characters.")
    if len(description) > 255: errors.append("Description cannot exceed 255 characters.")
    if errors:
        return jsonify({"error": " ".join(errors)}), 400

    conn = get_db()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("INSERT INTO product_categories (name, description, is_active) VALUES (%s, %s, %s)",
                    (name, description or None, is_active))
        conn.commit()
        return jsonify({"ok": True, "id": cur.lastrowid})
    except Exception as e:
        conn.rollback()
        if "Duplicate entry" in str(e):
            return jsonify({"error": f"A category named '{name}' already exists."}), 400
        return jsonify({"error": str(e)}), 400
    finally:
        cur.close()

@products_bp.route("/api/product-categories/<int:cat_id>", methods=["PUT"])
@require_jwt
def update_category(cat_id):
    if not check_permission(request.user_id, 'products.categories.edit'):
        abort(401)
    data = request.get_json(force=True)

    name = (data.get("name") or "").strip()
    description = (data.get("description") or "").strip()
    is_active = bool(data.get("is_active", True))

    errors = []
    if not name:            errors.append("Category name is required.")
    elif len(name) > 80:    errors.append("Category name cannot exceed 80 characters.")
    if len(description) > 255: errors.append("Description cannot exceed 255 characters.")
    if errors:
        return jsonify({"error": " ".join(errors)}), 400

    conn = get_db()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("SELECT id FROM product_categories WHERE id=%s", (cat_id,))
        if not cur.fetchone():
            return jsonify({"error": "Category not found."}), 404

        cur.execute("UPDATE product_categories SET name=%s, description=%s, is_active=%s WHERE id=%s",
                    (name, description or None, is_active, cat_id))
        conn.commit()
        return jsonify({"ok": True})
    except Exception as e:
        conn.rollback()
        if "Duplicate entry" in str(e):
            return jsonify({"error": f"A category named '{name}' already exists."}), 400
        return jsonify({"error": str(e)}), 400
    finally:
        cur.close()

@products_bp.route("/api/product-categories/<int:cat_id>", methods=["DELETE"])
@require_jwt
def delete_category(cat_id):
    if not check_permission(request.user_id, 'products.categories.delete'):
        abort(401)
    conn = get_db()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("SELECT id FROM product_categories WHERE id=%s", (cat_id,))
        if not cur.fetchone():
            return jsonify({"error": "Category not found."}), 404
        cur.execute("DELETE FROM product_categories WHERE id=%s", (cat_id,))
        conn.commit()
        return jsonify({"ok": True})
    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 400
    finally:
        cur.close()

@products_bp.route("/api/products", methods=["GET"])
@require_jwt
def list_products():
    if not check_permission(request.user_id, 'products.view_list'):
        abort(401)
    conn = get_db()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("""
            SELECT 
                p.id, p.name, p.sku, p.description, p.category_id, 
                p.unit, p.base_price, p.total_stock, p.available_stock,
                p.visible, pc.name AS category_name
            FROM products p
            LEFT JOIN product_categories pc ON pc.id = p.category_id
            ORDER BY p.id DESC
        """)
        products = cur.fetchall()
        for p in products:
            cur.execute("SELECT id, image, sort_order FROM product_images WHERE product_id=%s ORDER BY sort_order ASC", (p["id"],))
            imgs = []
            for r in cur.fetchall():
                b64 = base64.b64encode(r["image"]).decode("ascii")
                imgs.append({"id": r["id"], "data": f"data:image/png;base64,{b64}"})
            p["images"] = imgs
        return jsonify(products)
    finally:
        cur.close()

@products_bp.route("/api/products", methods=["POST"])
@require_jwt
def create_product():
    if not check_permission(request.user_id, 'products.create'):
        abort(401)

    f = request.form
    name = (f.get("name") or "").strip()
    sku = (f.get("sku") or "").strip()
    unit = (f.get("unit") or "").strip()
    description = (f.get("description") or "").strip()
    category_id = f.get("category_id") or None
    base_price = f.get("base_price", type=float, default=0)
    total_stock = f.get("total_stock", type=int, default=0)
    avail_stock = f.get("available_stock", type=int, default=0)
    visible = f.get("visible", "0") == "1"
    errors = []
    if not name:              errors.append("Product name is required.")
    elif len(name) > 120:     errors.append("Product name cannot exceed 120 characters.")
    if not sku:               errors.append("SKU is required.")
    elif len(sku) > 50:       errors.append("SKU cannot exceed 50 characters.")
    if not unit:              errors.append("Unit is required.")
    elif len(unit) > 30:      errors.append("Unit cannot exceed 30 characters.")
    if not category_id:       errors.append("Category is required.")
    if base_price < 0:        errors.append("Price must be ≥ 0.")
    if total_stock < 0:       errors.append("Total stock must be ≥ 0.")
    if avail_stock < 0:       errors.append("Available stock must be ≥ 0.")
    if avail_stock > total_stock: errors.append("Available stock cannot exceed total stock.")
    uploaded_files = request.files.getlist("images")
    for uf in uploaded_files:
        if uf.content_type not in ALLOWED_MIME:
            errors.append(f"Image '{uf.filename}' has unsupported type.")
        uf.seek(0, 2)
        if uf.tell() > MAX_IMG_BYTES:
            errors.append(f"Image '{uf.filename}' exceeds 5 MB limit.")
        uf.seek(0)

    if errors:
        return jsonify({"error": " ".join(errors)}), 400

    conn = get_db()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("""
            INSERT INTO products 
                (name, sku, description, category_id, unit, base_price, 
                 total_stock, available_stock, visible, created_by_user_id)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        """, (name, sku, description, category_id, unit, base_price,
              total_stock, avail_stock, visible, request.user_id))
        product_id = cur.lastrowid
        if total_stock > 0:
            log_movement(cur, product_id, total_stock, 'restocked', request.user_id, 'manual', "Initial stock")
        for i, uf in enumerate(uploaded_files, start=1):
            blob = uf.read()
            cur.execute("INSERT INTO product_images (product_id, image, sort_order) VALUES (%s, %s, %s)",
                        (product_id, blob, i))

        cur.execute("SELECT groupbuy_id FROM groupbuys WHERE status = 'Active' AND start_datetime <= NOW() AND end_datetime >= NOW() ")
        active_groupbuys = cur.fetchall()
        
        for gb in active_groupbuys:
            cur.execute("""
                INSERT INTO groupbuy_products 
                (groupbuy_id, product_id, price_override, max_quantity_per_buyer, total_product_limit)
                VALUES (%s, %s, NULL, NULL, NULL)
            """, (gb['groupbuy_id'], product_id))

        conn.commit()
        return jsonify({"ok": True, "id": product_id})
    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 400
    finally:
        cur.close()

@products_bp.route("/api/products/<int:product_id>", methods=["PUT"])
@require_jwt
def update_product(product_id):
    if not check_permission(request.user_id, 'products.edit'):
        abort(401)

    f = request.form
    name        = (f.get("name") or "").strip()
    sku         = (f.get("sku") or "").strip()
    unit        = (f.get("unit") or "").strip()
    description = (f.get("description") or "").strip()
    category_id = f.get("category_id") or None
    base_price  = f.get("base_price", type=float, default=0)
    total_stock = f.get("total_stock", type=int, default=0)
    avail_stock = f.get("available_stock", type=int, default=0)
    visible     = f.get("visible", "0") == "1"
    errors = []
    if not name:              errors.append("Product name is required.")
    elif len(name) > 120:     errors.append("Product name cannot exceed 120 characters.")
    if not sku:               errors.append("SKU is required.")
    elif len(sku) > 50:       errors.append("SKU cannot exceed 50 characters.")
    if not unit:              errors.append("Unit is required.")
    elif len(unit) > 30:      errors.append("Unit cannot exceed 30 characters.")
    if not category_id:       errors.append("Category is required.")
    if base_price < 0:        errors.append("Price must be ≥ 0.")
    if total_stock < 0:       errors.append("Total stock must be ≥ 0.")
    if avail_stock < 0:       errors.append("Available stock must be ≥ 0.")
    if avail_stock > total_stock: errors.append("Available stock cannot exceed total stock.")
    uploaded_files = request.files.getlist("images")
    for uf in uploaded_files:
        if uf.content_type not in ALLOWED_MIME:
            errors.append(f"Image '{uf.filename}' has unsupported type.")
        uf.seek(0, 2)
        if uf.tell() > MAX_IMG_BYTES:
            errors.append(f"Image '{uf.filename}' exceeds 5 MB limit.")
        uf.seek(0)

    if errors:
        return jsonify({"error": " ".join(errors)}), 400

    conn = get_db()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("SELECT total_stock, available_stock FROM products WHERE id=%s", (product_id,))
        old_val = cur.fetchone()
        if not old_val:
            return jsonify({"error": "Product not found"}), 404

        cur.execute("""
            UPDATE products SET 
                name=%s, sku=%s, description=%s, category_id=%s,
                unit=%s, base_price=%s, total_stock=%s, available_stock=%s,
                visible=%s, updated_by_user_id=%s
            WHERE id=%s
        """, (name, sku, description, category_id, unit, base_price,
              total_stock, avail_stock, visible, request.user_id, product_id))
        diff = total_stock - old_val['total_stock']
        if diff != 0:
            reason = 'restocked' if diff > 0 else 'cancelled'
            log_movement(cur, product_id, abs(diff), reason, request.user_id, 'manual', "Manual stock update via Edit")
        
        if not visible:
            cur.execute("DELETE FROM groupbuy_products WHERE product_id = %s", (product_id,))
        else:
            cur.execute("""
                SELECT g.groupbuy_id 
                FROM groupbuys g
                WHERE g.status = 'Active' 
                AND g.start_datetime <= NOW() 
                AND g.end_datetime >= NOW()
                AND NOT EXISTS (
                    SELECT 1 FROM groupbuy_products gp 
                    WHERE gp.groupbuy_id = g.groupbuy_id 
                    AND gp.product_id = %s
                )
            """, (product_id,))
            missing_groupbuys = cur.fetchall()
            
            for gb in missing_groupbuys:
                cur.execute("""
                    INSERT INTO groupbuy_products 
                    (groupbuy_id, product_id, price_override, max_quantity_per_buyer, total_product_limit)
                    VALUES (%s, %s, NULL, NULL, NULL)
                """, (gb['groupbuy_id'], product_id))
        keep_ids = json.loads(f.get("keep_image_ids", "[]"))
        if keep_ids:
            placeholders = ",".join(["%s"] * len(keep_ids))
            cur.execute(f"DELETE FROM product_images WHERE product_id=%s AND id NOT IN ({placeholders})",
                        [product_id] + keep_ids)
        else:
            cur.execute("DELETE FROM product_images WHERE product_id=%s", (product_id,))
        cur.execute("SELECT COALESCE(MAX(sort_order), 0) AS mx FROM product_images WHERE product_id=%s", (product_id,))
        next_order = cur.fetchone()["mx"] + 1
        for uf in uploaded_files:
            blob = uf.read()
            cur.execute("INSERT INTO product_images (product_id, image, sort_order) VALUES (%s, %s, %s)",
                        (product_id, blob, next_order))
            next_order += 1

        conn.commit()
        return jsonify({"ok": True})
    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 400
    finally:
        cur.close()

@products_bp.route("/api/products/<int:product_id>", methods=["DELETE"])
@require_jwt
def delete_product(product_id):
    if not check_permission(request.user_id, 'products.delete'):
        abort(401)
    conn = get_db()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("SELECT COUNT(*) as order_count FROM groupbuy_orders WHERE product_id = %s", (product_id,))
        result = cur.fetchone()
        if result['order_count'] > 0:
            return jsonify({
                "error": "Cannot delete product that has existing orders. Please cancel orders first."
            }), 400
        
        cur.execute("DELETE FROM groupbuy_products WHERE product_id=%s", (product_id,))
        cur.execute("DELETE FROM products WHERE id=%s", (product_id,))
        conn.commit()
        return jsonify({"ok": True})
    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 400
    finally:
        cur.close()

@products_bp.route("/api/products/<int:product_id>/movements", methods=["GET"])
@require_jwt
def product_movements(product_id):
    if not check_permission(request.user_id, 'products.view_details'):
        abort(401)
    conn = get_db()
    cur = conn.cursor(dictionary=True)
    try:
        cur.execute("""
            SELECT m.*, u.display_name as creator_name
            FROM inventory_movements m
            LEFT JOIN users u ON m.movement_user_id = u.id
            WHERE m.product_id=%s 
            ORDER BY m.created_at DESC LIMIT 50
        """, (product_id,))
        return jsonify(cur.fetchall())  
    finally:
        cur.close()
        

@products_bp.route("/api/products/<int:product_id>/adjust-stock", methods=["POST"])
@require_jwt
def adjust_stock(product_id):
    if not check_permission(request.user_id, 'products.edit'):
        abort(401)
    
    data = request.get_json()
    qty = int(data.get("changed_qty", 0))
    reason = data.get("reason") 
    ref_info = data.get("reference_info")

    conn = get_db()
    cur = conn.cursor(dictionary=True)
    try:
        if reason == 'restocked':
            cur.execute("UPDATE products SET total_stock=total_stock+%s, available_stock=available_stock+%s WHERE id=%s", (qty, qty, product_id))
        elif reason == 'reserved':
            cur.execute("UPDATE products SET available_stock=available_stock-%s WHERE id=%s", (qty, product_id))
        elif reason == 'completed':
            cur.execute("UPDATE products SET total_stock=total_stock-%s WHERE id=%s", (qty, product_id))
        elif reason == 'cancelled':
            cur.execute("UPDATE products SET available_stock=available_stock+%s WHERE id=%s", (qty, product_id))

        log_movement(cur, product_id, qty, reason, request.user_id, 'manual', ref_info)
        
        conn.commit()
        return jsonify({"ok": True})
    except Exception as e:
        conn.rollback()
        return jsonify({"error": str(e)}), 400
    finally:
        cur.close()