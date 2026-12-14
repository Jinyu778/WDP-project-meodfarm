let cartItems = [];
let cartTotal = 0;
document.addEventListener('DOMContentLoaded', function () {
    startCountdown();
    loadCart();
    setupEventListeners();
});

function startCountdown() {
    const endDate = new Date(groupbuyData.endDate);
    const timerElement = document.getElementById('countdownTimer');
    if (!timerElement) return;

    function updateTimer() {
        const now = new Date();
        const diff = endDate - now;

        if (diff <= 0) {
            timerElement.textContent = 'Ended';
            timerElement.parentElement.classList.remove('text-danger');
            timerElement.parentElement.classList.add('text-secondary');
            disableAllAddButtons();
            return;
        }

        const days = Math.floor(diff / (1000 * 60 * 60 * 24));
        const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
        const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((diff % (1000 * 60)) / 1000);

        let timeString = '';
        if (days > 0) {
            timeString = `${days}d ${hours}h ${minutes}m`;
        } else if (hours > 0) {
            timeString = `${hours}h ${minutes}m ${seconds}s`;
        } else {
            timeString = `${minutes}m ${seconds}s`;
        }

        timerElement.textContent = timeString;
    }

    updateTimer();
    setInterval(updateTimer, 1000);
}

function updateQuantity(productId, change) {
    const input = document.getElementById(`quantity-${productId}`);
    if (!input) return;

    let currentValue = parseInt(input.value) || 0;
    let newValue = currentValue + change;
    const max = parseInt(input.max);
    const min = parseInt(input.min);

    if (newValue < min) newValue = min;
    if (newValue > max) {
        newValue = max;
        if (change > 0) {
            showNotification(`Maximum ${max} units allowed`, 'warning');
        }
    }

    input.value = newValue;
}

function validateQuantity(productId) {
    const input = document.getElementById(`quantity-${productId}`);
    if (!input) return false;

    let value = parseInt(input.value);
    const max = parseInt(input.max);
    const min = parseInt(input.min);

    if (isNaN(value) || value < min) {
        input.value = min;
        return false;
    }

    if (value > max) {
        input.value = max;
        showNotification(`Maximum ${max} units allowed`, 'warning');
        return false;
    }

    return true;
}

async function addToCart(productId) {
    const input = document.getElementById(`quantity-${productId}`);
    if (!input) {
        showNotification('Error: Product not found', 'danger');
        return;
    }

    const quantity = parseInt(input.value) || 0;
    const productName = input.getAttribute('data-name');

    if (quantity <= 0) {
        showNotification('Please select a quantity greater than 0', 'warning');
        input.focus();
        return;
    }

    if (!validateQuantity(productId)) return;

    const productCard = input.closest('.product-card');
    const addButton = productCard ? productCard.querySelector('.btn-primary') : null;

    try {
        if (addButton) {
            addButton.disabled = true;
            addButton.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Adding...';
        }

        const response = await fetch('/cart/api/add', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                groupbuy_id: groupbuyData.id,
                product_id: productId,
                quantity: quantity
            })
        });

        const data = await response.json();

        if (response.ok && data.success) {
            await loadCart();
            input.value = 0;
            showNotification(`${quantity}x ${productName} added to cart!`, 'success');

            if (addButton) {
                addButton.classList.remove('btn-primary');
                addButton.classList.add('btn-success');
                addButton.innerHTML = '<i class="bi bi-check2 me-2"></i>Added!';
                setTimeout(() => {
                    addButton.classList.remove('btn-success');
                    addButton.classList.add('btn-primary');
                    addButton.innerHTML = '<i class="bi bi-cart-plus me-2"></i>Add to Cart';
                    addButton.disabled = false;
                }, 1500);
            }
        } else {
            throw new Error(data.error || 'Failed to add to cart');
        }
    } catch (error) {
        console.error('Error adding to cart:', error);
        showNotification(error.message || 'Error adding to cart', 'danger');

        if (addButton) {
            addButton.disabled = false;
            addButton.innerHTML = '<i class="bi bi-cart-plus me-2"></i>Add to Cart';
        }
    }
}

async function loadCart() {
    try {
        const response = await fetch(`/cart/api/cart?groupbuy_id=${groupbuyData.id}`);
        const data = await response.json();

        if (response.ok) {
            cartItems = data.items || [];
        } else {
            console.error('Failed to load cart:', data);
            cartItems = [];
        }
        updateCartDisplay();
    } catch (error) {
        console.error('Error loading cart:', error);
        cartItems = [];
        updateCartDisplay();
    }
}

function updateCartDisplay() {
    let totalItems = 0;
    let totalPrice = 0;

    cartItems.forEach(item => {
        totalItems += item.quantity;
        totalPrice += parseFloat(item.price) * item.quantity;
    });

    cartTotal = totalPrice;

    const cartItemCountEl = document.getElementById('cartItemCount');
    const cartTotalEl = document.getElementById('cartTotal');

    if (cartItemCountEl) cartItemCountEl.textContent = totalItems;
    if (cartTotalEl) cartTotalEl.textContent = totalPrice.toFixed(2);

    const viewBtn = document.getElementById('viewCartBtn');
    const clearBtn = document.getElementById('clearCartBtn');

    if (viewBtn && clearBtn) {
        viewBtn.disabled = totalItems === 0;
        clearBtn.disabled = totalItems === 0;
    }

    updateProgressBar();
}

function updateProgressBar() {
    const progressSection = document.getElementById('progressSection');

    if (!progressSection || groupbuyData.minimumSpendType === 'none') {
        if (progressSection) progressSection.style.display = 'none';
        return;
    }

    progressSection.style.display = 'block';

    let currentValue = 0;
    const targetValue = groupbuyData.minimumSpendValue;

    if (groupbuyData.minimumSpendType === 'spend') {
        currentValue = cartTotal;
    } else if (groupbuyData.minimumSpendType === 'quantity') {
        currentValue = cartItems.reduce((sum, item) => sum + item.quantity, 0);
    }

    const percentage = targetValue > 0 ? Math.min((currentValue / targetValue) * 100, 100) : 0;

    const currentProgressEl = document.getElementById('currentProgress');
    const progressBarEl = document.getElementById('progressBar');
    const progressPercentEl = document.getElementById('progressPercent');

    if (currentProgressEl) {
        currentProgressEl.textContent = groupbuyData.minimumSpendType === 'spend'
            ? currentValue.toFixed(2)
            : currentValue;
    }

    if (progressBarEl) {
        progressBarEl.style.width = percentage + '%';
        progressBarEl.setAttribute('aria-valuenow', percentage);

        progressBarEl.classList.remove('bg-danger', 'bg-warning', 'bg-success');
        if (percentage < 50) {
            progressBarEl.classList.add('bg-danger');
        } else if (percentage < 100) {
            progressBarEl.classList.add('bg-warning');
        } else {
            progressBarEl.classList.add('bg-success');
        }
    }

    if (progressPercentEl) {
        progressPercentEl.textContent = percentage.toFixed(1) + '%';
    }
}

async function clearCart() {
    if (!confirm('Are you sure you want to clear your entire cart?')) return;

    try {
        const response = await fetch('/cart/api/clear', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ groupbuy_id: groupbuyData.id })
        });

        const data = await response.json();

        if (response.ok) {
            cartItems = [];
            updateCartDisplay();
            showNotification('Cart cleared', 'info');
        } else {
            throw new Error(data.error || 'Failed to clear cart');
        }
    } catch (error) {
        console.error('Error clearing cart:', error);
        showNotification(error.message || 'Error clearing cart', 'danger');
    }
}

function setupEventListeners() {
    const viewCartBtn = document.getElementById('viewCartBtn');
    if (viewCartBtn) {
        viewCartBtn.addEventListener('click', () => {
            window.location.href = `/cart/summary/${groupbuyData.id}`;
        });
    }

    const clearCartBtn = document.getElementById('clearCartBtn');
    if (clearCartBtn) {
        clearCartBtn.addEventListener('click', clearCart);
    }
}

function disableAllAddButtons() {
    document.querySelectorAll('.product-card .btn-primary').forEach(btn => {
        btn.disabled = true;
        btn.innerHTML = '<i class="bi bi-x-circle me-2"></i>Groupbuy Ended';
        btn.classList.remove('btn-primary');
        btn.classList.add('btn-secondary');
    });
    document.querySelectorAll('.quantity-input').forEach(input => {
        input.disabled = true;
    });
    document.querySelectorAll('.input-group .btn-outline-secondary').forEach(btn => {
        btn.disabled = true;
    });
}

function showNotification(message, type = 'info') {
    const existingToasts = document.querySelectorAll('.alert.position-fixed');
    existingToasts.forEach(toast => toast.remove());

    const toast = document.createElement('div');
    toast.className = `alert alert-${type} alert-dismissible fade show position-fixed`;
    toast.style.cssText = 'top: 20px; right: 20px; z-index: 9999; min-width: 300px; box-shadow: 0 4px 6px rgba(0,0,0,0.1);';
    toast.setAttribute('role', 'alert');

    const icons = {
        success: 'check-circle', warning: 'exclamation-triangle',
        danger: 'x-circle', info: 'info-circle'
    };

    toast.innerHTML = `
        <i class="bi bi-${icons[type] || 'info-circle'}-fill me-2"></i>
        ${message}
        <button type="button" class="btn-close" data-bs-dismiss="alert"></button>
    `;

    document.body.appendChild(toast);
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 150);
    }, 3000);
}
