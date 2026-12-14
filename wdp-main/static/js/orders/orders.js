document.addEventListener("DOMContentLoaded", function () {
  function showError(el, msg) {
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("d-none");
  }
  function hideError(el) {
    if (!el) return;
    el.classList.add("d-none");
    el.textContent = "";
  }
  function showSuccessModal(msg) {
    const msgEl = document.getElementById("success-message");
    if (msgEl) msgEl.textContent = msg;
    const modal = new bootstrap.Modal(document.getElementById("successModal"));
    modal.show();
  }
  function validateInt(value, min, max) {
    const n = parseInt(value, 10);
    if (isNaN(n) || n < min || n > max) return null;
    return n;
  }

  let editingOrderId = null;
  const editModal = document.getElementById("editOrderModal");
  const editOrderIdEl = document.getElementById("edit-order-id");
  const editQtyInput = document.getElementById("edit-qty-input");
  const editQtyError = document.getElementById("edit-order-error");
  const saveEditBtn = document.getElementById("save-edit-btn");

  document.addEventListener("click", function (e) {
    const editBtn = e.target.closest(".edit-order-btn");
    if (editBtn) {
      e.preventDefault();
      editingOrderId = editBtn.dataset.orderId;
      const currentQty = editBtn.dataset.quantity || editBtn.closest("tr").dataset.quantity;
      if (editOrderIdEl) editOrderIdEl.textContent = editingOrderId;
      if (editQtyInput) {
        editQtyInput.value = currentQty;
        editQtyInput.classList.remove("is-invalid");
      }
      hideError(editQtyError);
      new bootstrap.Modal(editModal).show();
    }
  });

  if (saveEditBtn) {
    saveEditBtn.addEventListener("click", function () {
      if (!editingOrderId) return;
      hideError(editQtyError);

      const qty = validateInt(editQtyInput.value, 1, 9999);
      if (!qty) {
        editQtyInput.classList.add("is-invalid");
        return;
      }
      editQtyInput.classList.remove("is-invalid");

      saveEditBtn.disabled = true;
      saveEditBtn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';

      fetch(`/api/orders/${editingOrderId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quantity: qty }),
      })
        .then(res => res.json().then(body => ({ ok: res.ok, body })))
        .then(({ ok, body }) => {
          saveEditBtn.disabled = false;
          saveEditBtn.textContent = "Save Changes";

          if (!ok) {
            showError(editQtyError, body.error || "Failed to update order");
            return;
          }

          bootstrap.Modal.getInstance(editModal).hide();
          showSuccessModal("Order updated successfully!");
          document.getElementById("success-ok-btn").onclick = () => location.reload();
        })
        .catch(() => {
          saveEditBtn.disabled = false;
          saveEditBtn.textContent = "Save Changes";
          showError(editQtyError, "Network error. Please try again.");
        });
    });
  }

  let cancellingOrderId = null;
  const cancelModal = document.getElementById("cancelConfirmModal");
  const cancelOrderIdEl = document.getElementById("cancel-order-id");
  const confirmCancelBtn = document.getElementById("confirmCancelBtn");

  document.addEventListener("click", function (e) {
    const cancelBtn = e.target.closest(".cancel-btn");
    if (cancelBtn) {
      e.preventDefault();
      cancellingOrderId = cancelBtn.dataset.orderId;
      if (cancelOrderIdEl) cancelOrderIdEl.textContent = cancellingOrderId;
      new bootstrap.Modal(cancelModal).show();
    }
  });

  if (confirmCancelBtn) {
    confirmCancelBtn.addEventListener("click", function () {
      if (!cancellingOrderId) return;

      confirmCancelBtn.disabled = true;
      confirmCancelBtn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';

      fetch(`/api/orders/${cancellingOrderId}`, { method: "DELETE" })
        .then(res => res.json().then(body => ({ ok: res.ok, body })))
        .then(({ ok, body }) => {
          confirmCancelBtn.disabled = false;
          confirmCancelBtn.textContent = "Confirm Cancel";

          if (!ok) {
            alert(body.error || "Failed to cancel order");
            bootstrap.Modal.getInstance(cancelModal).hide();
            return;
          }

          bootstrap.Modal.getInstance(cancelModal).hide();
          showSuccessModal("Order cancelled successfully!");
          document.getElementById("success-ok-btn").onclick = () => location.reload();
        })
        .catch(() => {
          confirmCancelBtn.disabled = false;
          confirmCancelBtn.textContent = "Confirm Cancel";
          alert("Network error. Please try again.");
        });
    });
  }

  document.addEventListener("click", function (e) {
    const groupbuyBtn = e.target.closest(".groupbuy-btn");
    if (!groupbuyBtn) return;
    e.preventDefault();

    const gbId = groupbuyBtn.dataset.groupbuyId;
    const hint = document.getElementById("order-hint");
    const selectedGroupbuy = document.getElementById("selected-groupbuy");
    const selectedGroupbuyId = document.getElementById("selected-groupbuy-id");
    const orderTable = document.getElementById("order-table");
    const noOrdersMsg = document.getElementById("no-orders-msg");

    if (!hint || !orderTable) return;

    hint.classList.add("d-none");
    selectedGroupbuy.classList.remove("d-none");
    selectedGroupbuyId.textContent = gbId;
    orderTable.classList.remove("d-none");
    if (noOrdersMsg) noOrdersMsg.classList.add("d-none");

    let visibleCount = 0;
    document.querySelectorAll(".order-row").forEach(row => {
      if (row.dataset.groupbuy === gbId) {
        row.classList.remove("d-none");
        visibleCount++;
      } else {
        row.classList.add("d-none");
      }
    });

    if (visibleCount === 0) {
      orderTable.classList.add("d-none");
      if (noOrdersMsg) noOrdersMsg.classList.remove("d-none");
    }

    orderTable.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  document.addEventListener("click", function (e) {
    const staffBtn = e.target.closest(".staff-groupbuy-btn");
    if (!staffBtn) return;
    e.preventDefault();

    const gbId = staffBtn.dataset.groupbuyId;
    const detailEl = document.getElementById("staff-order-detail");
    if (!detailEl) return;

    detailEl.innerHTML = '<div class="text-muted p-2"><span class="spinner-border spinner-border-sm"></span> Loading…</div>';

    fetch(`/api/staff-orders/${gbId}`)
      .then(res => {
        if (!res.ok) throw new Error("Failed");
        return res.json();
      })
      .then(orders => {
        if (!orders || orders.length === 0) {
          detailEl.innerHTML = '<p class="text-muted p-2">No orders found for this groupbuy.</p>';
          return;
        }

        let totalQty = 0;
        let totalPrice = 0;

        let html = `
          <div class="table-responsive">
          <table class="table table-bordered table-sm mb-0 align-middle">
            <thead class="table-light">
              <tr>
                <th>Order #</th>
                <th>Member</th>
                <th>Product</th>
                <th>Qty</th>
                <th>Unit Price</th>
                <th>Line Total</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>`;

        orders.forEach(o => {
          totalQty += o.quantity;
          totalPrice += o.line_total;
          const statusBadge = o.order_status === "Incompleted"
            ? '<span class="badge bg-warning text-dark">Pending</span>'
            : '<span class="badge bg-success">Completed</span>';

          html += `
              <tr>
                <td>${o.order_id}</td>
                <td>${escapeHtml(o.member_name)}</td>
                <td>${escapeHtml(o.product_name)}</td>
                <td>${o.quantity}</td>
                <td>$${Number(o.price).toFixed(2)}</td>
                <td>$${Number(o.line_total).toFixed(2)}</td>
                <td>${statusBadge}</td>
              </tr>`;
        });

        html += `
            </tbody>
            <tfoot class="table-light fw-bold">
              <tr>
                <td colspan="3">Totals</td>
                <td>${totalQty}</td>
                <td></td>
                <td>$${totalPrice.toFixed(2)}</td>
                <td></td>
              </tr>
            </tfoot>
          </table>
          </div>`;

        detailEl.innerHTML = html;
      })
      .catch(() => {
        detailEl.innerHTML = '<p class="text-danger p-2">Error loading order details.</p>';
      });
  });

  function escapeHtml(text) {
    if (!text) return "";
    const d = document.createElement("div");
    d.textContent = text;
    return d.innerHTML;
  }

});


