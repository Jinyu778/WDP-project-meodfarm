DROP SCHEMA IF EXISTS meod_farm;
CREATE SCHEMA IF NOT EXISTS meod_farm;
USE meod_farm;

SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS permissions;
CREATE TABLE permissions (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    identifier VARCHAR(100) NOT NULL UNIQUE,
    description VARCHAR(255) NOT NULL,
    category VARCHAR(50) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

DROP TABLE IF EXISTS roles;
CREATE TABLE roles (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(50) NOT NULL UNIQUE,
    description TEXT,
    is_system_role BOOLEAN DEFAULT FALSE,
    priority INT NULL, 
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

DROP TABLE IF EXISTS role_permissions;
CREATE TABLE role_permissions (
    role_id INT UNSIGNED NOT NULL,
    permission_id INT UNSIGNED NOT NULL,
    assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    
    PRIMARY KEY (role_id, permission_id),
    FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
    FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
);

DROP TABLE IF EXISTS user_permissions;
CREATE TABLE user_permissions (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    permission_id INT UNSIGNED NOT NULL,
    is_granted BOOLEAN NOT NULL DEFAULT TRUE,
    
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    
    UNIQUE KEY idx_user_perm (user_id, permission_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (permission_id) REFERENCES permissions(id) ON DELETE CASCADE
);

DROP TABLE IF EXISTS users;
CREATE TABLE users (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    email_blind_index VARBINARY(64) NOT NULL, 
    password_hash VARCHAR(255) NULL,
    public_key TEXT NULL,
    encrypted_private_key_primary TEXT NULL,
    kdf_salt_primary VARBINARY(32) NULL,
    encrypted_private_key_recovery TEXT NULL,
    kdf_salt_recovery VARBINARY(32) NULL,
    encrypted_profile_blob LONGBLOB NULL,
    role_id INT UNSIGNED NOT NULL,
    
    status ENUM('active', 'inactive', 'pending_setup') NOT NULL DEFAULT 'pending_setup',
    display_name VARCHAR(100) NULL,
    email_mask VARCHAR(100) NULL,
    support_id VARCHAR(10) NULL,
	invite_token_hash VARCHAR(255) NULL,
	invite_expiry TIMESTAMP NULL,
    
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    
    UNIQUE KEY idx_blind_email (email_blind_index),
    FOREIGN KEY (role_id) REFERENCES roles(id)
);

DROP TABLE IF EXISTS user_audit_logs;
CREATE TABLE user_audit_logs (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    action VARCHAR(50) NOT NULL, 
    ip_address VARCHAR(45),
    user_agent VARCHAR(255),
    details JSON,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

INSERT IGNORE INTO permissions (identifier, description, category) VALUES 
('user.view_list',      'View list of staff and leaders', 'User'),
('user.view_details',   'View specific user details', 'User'),
('user.edit_role',      'Change a user role', 'User'),
('user.edit_status',    'Change a user status', 'User'),
('user.edit_permissions', 'Change a user\'s permissions', 'User'),
('user.delete',         'Delete a user', 'User'),
('user.add_leader',    'Invites a leader', 'User'),
('user.add_staff',     'Adds a staff member', 'User'),
('security.audit',       'View user audit logs', 'User'),

('role.view_list',     'View list of roles', 'Role'),
('role.view_details',  'View specific role details', 'Role'),
('role.create',        'Create new roles', 'Role'),
('role.edit_name',     'Change a role name', 'Role'),
('role.edit_description', 'Change a role description', 'Role'),
('role.edit_permissions', 'Change a role\'s permissions', 'Role'),
('role.edit_priority', 'Change a role\'s priority level', 'Role'),
('role.delete', 'Delete a role', 'Role'),

('groupbuy.view_own',   'View joined groupbuys', 'Groupbuy'),
('groupbuy.view_list',  'View all active groupbuys', 'Groupbuy'),
('groupbuy.view_detail','View groupbuy products/prices', 'Groupbuy'),
('groupbuy.join',       'Join a groupbuy', 'Groupbuy'),
('groupbuy.create',     'Create and draft a groupbuy', 'Groupbuy'),
('groupbuy.finalize',    'Finalize a groupbuy', 'Groupbuy'),
('groupbuy.manage',     'Edit/Cancel groupbuys', 'Groupbuy'),
('groupbuy.member.read', 'Read groupbuy member information', 'Groupbuy'),
('groupbuy.member.manage', 'Manage all groupbuy members, enabling the ability to kick them.', 'Groupbuy'),

('order.create',        'Place an order', 'Orders'),
('order.view_own',      'View own order history', 'Orders'),
('order.view_leader',   'View own order history and those of members in a groupbuy', 'Orders'),
('order.view_all',      'View all orders in a groupbuy', 'Orders'),
('order.fulfill',       'Mark orders as packed/ready', 'Orders'),
('order.delete',        'Delete existing and new orders', 'Orders'),

('products.view_list',     'View products list', 'Products'),
('products.view_details',  'View detailed product information', 'Products'),
('products.create',   'Create a new product', 'Products'),
('products.edit',     'Edit an existing product', 'Products'),
('products.delete',   'Delete a product', 'Products'),
('products.categories.view_list',     'View product categories list', 'Products'),
('products.categories.view_details',  'View detailed product category information', 'Products'),
('products.categories.create',   'Create a new product category', 'Products'),
('products.categories.edit',     'Edit an existing product category', 'Products'),
('products.categories.delete',   'Delete a product category', 'Products');

INSERT INTO roles (name, description, priority, is_system_role) VALUES 
('Admin',  'Superuser', 5000, TRUE),
('Staff',  'Farm Employee', 1000, TRUE),
('Leader', 'Groupbuy Leader', 500, TRUE),
('Buyer',  'Standard Customer', 100, TRUE);

DELETE FROM role_permissions;

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p
WHERE r.name = 'Buyer' 
AND p.identifier IN (
    'groupbuy.view_own', 'groupbuy.view_detail', 'groupbuy.join',
    'order.create', 'order.view_own'
);

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p
WHERE r.name = 'Leader' 
AND p.identifier IN ('groupbuy.view_own', 'groupbuy.join', 'groupbuy.view_detail', 'groupbuy.create', 'groupbuy.finalize', 'groupbuy.manage', 'groupbuy.member.read', 'order.create', 'order.view_own', 'order.view_leader', 'order.fulfill');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p
WHERE r.name = 'Staff' 
AND (
    p.identifier LIKE 'products.%' OR 
    p.identifier LIKE 'order.%' OR 
    p.identifier LIKE 'groupbuy.%' OR
    p.identifier IN ('user.view_list', 'user.view_details', 'user.edit_status')
)
AND p.identifier NOT IN ('order.delete');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
WHERE r.name = 'Admin';

DROP TABLE IF EXISTS groupbuys;
DROP TABLE IF EXISTS groupbuy_members;
DROP TABLE IF EXISTS groupbuy_products;
DROP TABLE IF EXISTS groupbuy_orders;
DROP TABLE IF EXISTS groupbuy_progress;
DROP TABLE IF EXISTS notifications;


CREATE TABLE groupbuys (
    groupbuy_id INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
    title VARCHAR(255) NOT NULL,
    description VARCHAR(255) NOT NULL,
    created_by_user_id INT UNSIGNED NOT NULL,
    leader_id INT UNSIGNED NOT NULL,
    share_link VARCHAR(255) UNIQUE NOT NULL,
    start_datetime DATETIME NOT NULL,
    end_datetime DATETIME NOT NULL,
    status ENUM('Active','Finalised','Cancelled','Completed') DEFAULT 'Active',
    minimum_group_size INT DEFAULT 10,
    minimum_spend_type ENUM('none','spend','quantity') DEFAULT 'none',
    minimum_spend_value DECIMAL(10,2) DEFAULT 0,
    discount_base DECIMAL(5,2),
    ai_adjustment_flag BOOLEAN DEFAULT FALSE,
    FOREIGN KEY (created_by_user_id) REFERENCES users(id),
    FOREIGN KEY (leader_id) REFERENCES users(id)
);

CREATE TABLE groupbuy_members (
    member_id INT UNSIGNED,
    member_nickname VARCHAR(255),
    groupbuy_id INT UNSIGNED NOT NULL,
    join_datetime DATETIME DEFAULT CURRENT_TIMESTAMP,
    can_be_kicked BOOLEAN DEFAULT TRUE,
    FOREIGN KEY (groupbuy_id) REFERENCES groupbuys(groupbuy_id),
	FOREIGN KEY (member_id) REFERENCES users(id),
    PRIMARY KEY (member_id, groupbuy_id)
);

CREATE TABLE groupbuy_products (
    groupbuy_product_id INT PRIMARY KEY AUTO_INCREMENT,
    groupbuy_id INT UNSIGNED NOT NULL,
    product_id INT UNSIGNED NOT NULL,
    price_override DECIMAL(10,2),
    max_quantity_per_buyer INT DEFAULT 0,
    total_product_limit INT DEFAULT 0,
    FOREIGN KEY (groupbuy_id) REFERENCES groupbuys(groupbuy_id),
    FOREIGN KEY (product_id) REFERENCES products(id)
);

CREATE TABLE groupbuy_orders (
    order_id INT PRIMARY KEY AUTO_INCREMENT,
    groupbuy_id INT UNSIGNED NOT NULL,
    member_id INT UNSIGNED NOT NULL,
    product_id INT UNSIGNED NOT NULL,
    quantity INT NOT NULL,
    price DECIMAL(10,2) NOT NULL,
    confirmed_flag BOOLEAN DEFAULT FALSE,
    order_status ENUM('Completed','Incompleted') DEFAULT 'Incompleted',
    order_datetime TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (groupbuy_id) REFERENCES groupbuys(groupbuy_id),
    FOREIGN KEY (member_id) REFERENCES groupbuy_members(member_id),
    FOREIGN KEY (product_id) REFERENCES products(id)
);

CREATE TABLE groupbuy_progress (
    groupbuy_id INT UNSIGNED PRIMARY KEY,
    current_member_count INT DEFAULT 0,
    current_spend_total DECIMAL(10,2) DEFAULT 0,
    discount_applied BOOLEAN DEFAULT FALSE,
    discount_rate DECIMAL(5,2) DEFAULT 0,
    thresholds_hit VARCHAR(255),
    FOREIGN KEY (groupbuy_id) REFERENCES groupbuys(groupbuy_id)
);

CREATE TABLE notifications (
    notification_id INT PRIMARY KEY AUTO_INCREMENT,
    groupbuy_id INT UNSIGNED NOT NULL,
    recipient_id INT UNSIGNED NOT NULL,
    type ENUM('ghost_cart_reminder','finalisation_notice','extension_notice') NOT NULL,
    sent_by ENUM('system','leader','staff') NOT NULL,
    sent_datetime TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (groupbuy_id) REFERENCES groupbuys(groupbuy_id),
    FOREIGN KEY (recipient_id) REFERENCES users(id)
);

CREATE TABLE cart (
    cart_id INT AUTO_INCREMENT PRIMARY KEY,
    buyer_id INT UNSIGNED NOT NULL,
    groupbuy_id INT UNSIGNED NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    status VARCHAR(20) DEFAULT 'ACTIVE',

    UNIQUE (buyer_id, groupbuy_id),
    FOREIGN KEY (groupbuy_id) REFERENCES groupbuys(groupbuy_id),
    FOREIGN KEY (buyer_id) REFERENCES users(id)
);

SET FOREIGN_KEY_CHECKS = 0;

DROP TABLE IF EXISTS product_images;
DROP TABLE IF EXISTS inventory_movements;
DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS product_categories;

CREATE TABLE product_categories (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(80) NOT NULL UNIQUE,
    description VARCHAR(255) NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE products (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    sku VARCHAR(50) NOT NULL UNIQUE,
    description TEXT NULL,
    category_id INT UNSIGNED NULL,
    unit VARCHAR(30) NOT NULL,
    base_price DECIMAL(10,2) NOT NULL,
    total_stock INT NOT NULL,
    available_stock INT NOT NULL,
    visible BOOLEAN NOT NULL DEFAULT FALSE,
    created_by_user_id INT UNSIGNED NULL,
    updated_by_user_id INT UNSIGNED NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (category_id) REFERENCES product_categories(id) ON DELETE SET NULL,
    FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

-- PRODUCT IMAGES
CREATE TABLE product_images (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    product_id INT UNSIGNED NOT NULL,
    image LONGBLOB NOT NULL,
    sort_order INT NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

-- INVENTORY MOVEMENTS
CREATE TABLE inventory_movements (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    product_id INT UNSIGNED NOT NULL,
    changed_qty INT NOT NULL,
    reason ENUM('restocked', 'reserved', 'completed', 'cancelled') NOT NULL,
    reference_type ENUM('order', 'groupbuy', 'manual', 'system') NOT NULL,
    reference_info VARCHAR(255) NULL,
    movement_user_id INT UNSIGNED NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
    FOREIGN KEY (movement_user_id) REFERENCES users(id) ON DELETE SET NULL
);

-- ITEM DATA
INSERT INTO product_categories (name, description) VALUES
('Leafy Greens', 'Vegetables like spinach, kailan, komatsuna'),
('Fruits', 'Fresh farm fruits'),
('Herbs', 'Basil, mint, coriander'),
('Eggs', 'Farm eggs and related'),
('Others', 'Miscellaneous items');

SET FOREIGN_KEY_CHECKS = 1;