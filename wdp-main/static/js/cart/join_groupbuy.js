document.addEventListener('DOMContentLoaded', function () {
    const form = document.getElementById('joinGroupbuyForm');
    const codeInput = document.getElementById('groupbuyCode');
    const nicknameInput = document.getElementById('memberNickname');
    const nextBtn = document.getElementById('nextBtn');
    const backBtn = document.getElementById('backBtn');
    const submitBtn = form.querySelector('button[type="submit"]');

    const step1 = document.getElementById('step1');
    const step2 = document.getElementById('step2');

    let validatedGroupbuyId = null;
    let validatedGroupbuyTitle = null;

    if (prefillCode && prefillCode.length >= 4) {
        codeInput.value = prefillCode;
        validateCode();
        setTimeout(() => {
            nextBtn.click();
        }, 500);
    }

    codeInput.addEventListener('input', function () {
        this.value = this.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (this.value.length > 8) {
            this.value = this.value.substring(0, 8);
        }
        this.classList.remove('is-valid', 'is-invalid');
    });

    codeInput.addEventListener('blur', function () {
        validateCode();
    });

    codeInput.addEventListener('keypress', function (e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            nextBtn.click();
        }
    });

    nicknameInput.addEventListener('input', function () {
        this.classList.remove('is-valid', 'is-invalid');
        if (this.value.trim().length >= 1 && this.value.trim().length <= 100) {
            this.classList.add('is-valid');
        } else if (this.value.trim().length > 0) {
            this.classList.add('is-invalid');
        }
    });

    nicknameInput.addEventListener('keypress', function (e) {
        if (e.key === 'Enter') {
            e.preventDefault();
            form.dispatchEvent(new Event('submit'));
        }
    });

    nextBtn.addEventListener('click', async function () {
        if (!validateCode()) {
            codeInput.classList.add('is-invalid');
            return;
        }

        const code = codeInput.value.trim();
        showNextLoading(true);
        hideAlerts();

        try {
            const response = await fetch('/cart/api/validate-code', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ code: code })
            });

            const data = await response.json();

            if (response.ok && data.valid) {
                if (data.already_member) {
                    showSuccess('You are already a member of this groupbuy. Redirecting...');
                    setTimeout(() => {
                        window.location.href = `/cart/groupbuys/${data.groupbuy_id}`;
                    }, 1500);
                    return;
                }

                validatedGroupbuyId = data.groupbuy_id;
                validatedGroupbuyTitle = data.groupbuy_title;

                step1.classList.add('d-none');
                step2.classList.remove('d-none');

                document.getElementById('groupbuyTitle').textContent = validatedGroupbuyTitle;

                const displayName = sessionStorage.getItem('name') || localStorage.getItem('name');
                if (displayName) {
                    nicknameInput.value = displayName;
                    nicknameInput.classList.add('is-valid');
                }

                nicknameInput.focus();
            } else {
                showError(data.error || 'Invalid groupbuy code. Please try again.');
            }
        } catch (error) {
            console.error('Error:', error);
            showError('Connection error. Please check your internet connection and try again.');
        } finally {
            showNextLoading(false);
        }
    });

    backBtn.addEventListener('click', function () {
        step2.classList.add('d-none');
        step1.classList.remove('d-none');
        nicknameInput.value = '';
        nicknameInput.classList.remove('is-valid', 'is-invalid');
    });

    form.addEventListener('submit', async function (e) {
        e.preventDefault();

        const nickname = nicknameInput.value.trim();
        if (!nickname || nickname.length < 1 || nickname.length > 100) {
            nicknameInput.classList.add('is-invalid');
            return;
        }

        const code = codeInput.value.trim();

        showLoading(true);
        hideAlerts();

        try {
            const response = await fetch('/cart/api/join', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    code: code,
                    nickname: nickname
                })
            });

            const data = await response.json();

            if (response.ok && data.success) {
                showSuccess(data.message || 'Successfully joined groupbuy!');
                form.reset();

                setTimeout(() => {
                    window.location.href = `/cart/groupbuys/${data.groupbuy_id}`;
                }, 1500);
            } else {
                showError(data.error || 'Failed to join groupbuy. Please try again.');
                showLoading(false);
            }
        } catch (error) {
            console.error('Error:', error);
            showError('Connection error. Please check your internet connection and try again.');
            showLoading(false);
        }
    });

    function validateCode() {
        const code = codeInput.value.trim();

        if (code.length === 0) {
            codeInput.classList.remove('is-valid', 'is-invalid');
            return false;
        }

        const isValid = /^[A-Z0-9]{4,8}$/.test(code);

        if (isValid) {
            codeInput.classList.remove('is-invalid');
            codeInput.classList.add('is-valid');
        } else {
            codeInput.classList.remove('is-valid');
            codeInput.classList.add('is-invalid');
        }

        return isValid;
    }

    function showSuccess(message) {
        const alert = document.getElementById('successAlert');
        const messageSpan = document.getElementById('successMessage');
        messageSpan.textContent = message;
        alert.removeAttribute('hidden');
        alert.classList.add('show');
        setTimeout(() => {
            alert.classList.remove('show');
            alert.setAttribute('hidden', true);
        }, 5000);
    }

    function showError(message) {
        const alert = document.getElementById('errorAlert');
        const messageSpan = document.getElementById('errorMessage');
        messageSpan.textContent = message;
        alert.removeAttribute('hidden');
        alert.classList.add('show');
        setTimeout(() => {
            alert.classList.remove('show');
            alert.setAttribute('hidden', true);
        }, 5000);
    }

    function hideAlerts() {
        const successAlert = document.getElementById('successAlert');
        const errorAlert = document.getElementById('errorAlert');
        successAlert.classList.remove('show');
        errorAlert.classList.remove('show');
        successAlert.setAttribute('hidden', true);
        errorAlert.setAttribute('hidden', true);
    }

    function showNextLoading(isLoading) {
        if (isLoading) {
            nextBtn.disabled = true;
            nextBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Validating...';
        } else {
            nextBtn.disabled = false;
            nextBtn.innerHTML = '<i class="bi bi-arrow-right me-2"></i>Next';
        }
    }

    function showLoading(isLoading) {
        if (isLoading) {
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Joining...';
        } else {
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="bi bi-box-arrow-in-right me-2"></i>Join Groupbuy';
        }
    }
});
