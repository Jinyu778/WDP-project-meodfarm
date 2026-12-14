document.addEventListener('DOMContentLoaded', () => {
    let params = new URLSearchParams(window.location.search);
    let token = params.get('token');

    if (!token) {
        sessionStorage.setItem('temp_auth_message', 'Your invite link was invalid.');
        window.location.href = '/auth';
        return;
    }

    let setupButton = document.getElementById('setup-button');
    let setupForm = document.getElementById('setup-form');

    let recoveryCodeEl = document.getElementById('recovery-code');

    let recoveryTooltip = new bootstrap.Tooltip(recoveryCodeEl, {trigger: 'click hover'});

    const handleCopy = async (element, tooltip) => {
        let value = element.textContent.trim();
        try {
            await navigator.clipboard.writeText(value);
            tooltip.setContent({'.tooltip-inner': 'Copied!'});
            tooltip.show();
            setTimeout(() => {
                tooltip.hide();
                tooltip.setContent({'.tooltip-inner': 'Click to copy'});
            }, 1500);
        } catch (err) {
            console.error("Copy failed", err);
        }
    };

    recoveryCodeEl.addEventListener('click', () => handleCopy(recoveryCodeEl, recoveryTooltip));
    supportIdEl = document.getElementById('support-id');
    if (supportIdEl) {
        let supportTooltip = new bootstrap.Tooltip(supportIdEl, {trigger: 'click hover'});
        supportIdEl.addEventListener('click', () => handleCopy(supportIdEl, supportTooltip));
    }

    setupForm.addEventListener('submit', () => setupButton.click());

    setupButton.addEventListener('click', async (e) => {
        e.preventDefault();

        setupButton.classList.add('disabled');
        setupButton.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Setting up...';
        hideMessage();

        let nameEl = document.getElementById('setup-name');
        let emailEl = document.getElementById('setup-email');
        let passwordEl = document.getElementById('setup-password');
        let confirmEl = document.getElementById('setup-confirm-password');

        let name = nameEl.value.trim();
        let email = emailEl.value.trim().toLowerCase();
        let password = passwordEl.value;
        let confirm = confirmEl.value;

        if (!name || !email || !password || !confirm) {
            showMessage("Please fill in all fields.", 'error');
            resetButton();
            return;
        }

        if (password.length <= 8) {
            showMessage("Your password should be greater than 8 characters.", 'error');
            resetButton();
            return;
        }

        if (password !== confirm) {
            showMessage("Passwords do not match.", 'error');
            passwordEl.classList.add('is-invalid');
            confirmEl.classList.add('is-invalid');
            resetButton();
            return;
        }

        try {
            let keyPair = await generateIdentity();
            let privateKeyBuffer = await window.crypto.subtle.exportKey("pkcs8", keyPair.privateKey);

            // Primary Vault
            let saltPrimary = window.crypto.getRandomValues(new Uint8Array(16));
            let passwordKey = await deriveKey(password, saltPrimary);
            let encryptedPrivateKeyPrimary = await encryptAES(passwordKey, privateKeyBuffer);

            let saltRecovery = window.crypto.getRandomValues(new Uint8Array(16));
            let recoveryCode = generateRecoveryCode();
            let recoveryKey = await deriveKey(recoveryCode, saltRecovery);
            let encryptedPrivateKeyRecovery = await encryptAES(recoveryKey, privateKeyBuffer);

            let profileData = JSON.stringify({name, email});
            let profileBuffer = new TextEncoder().encode(profileData);
            let encryptedProfileBlob = await window.crypto.subtle.encrypt({name: "RSA-OAEP"}, keyPair.publicKey, profileBuffer);

            let blindEmail = await hashSHA256(email);
            let passwordToken = await hashSHA256(password + email);

            let spkiBuffer = await window.crypto.subtle.exportKey('spki', keyPair.publicKey);
            let exportedPublicKey = `-----BEGIN PUBLIC KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(spkiBuffer)))}\n-----END PUBLIC KEY-----`;

            let payload = {
                token: token,
                email_blind_index: blindEmail,
                password: passwordToken,
                public_key: exportedPublicKey,

                encrypted_private_key_primary: arrayBufferToHex(encryptedPrivateKeyPrimary),
                kdf_salt_primary: arrayBufferToHex(saltPrimary),

                encrypted_private_key_recovery: arrayBufferToHex(encryptedPrivateKeyRecovery),
                kdf_salt_recovery: arrayBufferToHex(saltRecovery),

                encrypted_profile_blob: arrayBufferToHex(encryptedProfileBlob)
            };

            let response = await fetch('/api/users/setup', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(payload)
            });

            let result = await response.json();

            if (!response.ok) {
                showMessage(result.error);
                resetButton()
                return;
            }

            document.getElementById('recovery-code').textContent = recoveryCode;
            let retrievedId = result.support_id;
            if (retrievedId) {
                let supportIdEl = document.getElementById('support-id');
                supportIdEl.textContent = retrievedId;
                let supportIdTooltip = new bootstrap.Tooltip(supportIdEl, {trigger: 'click hover'});
            } else
                document.getElementById('support-id-column').remove();

            let successModal = new bootstrap.Modal(document.getElementById('setupSuccessModal'));
            resetButton();
            successModal.show();

        } catch (err) {
            console.error(err);
            showMessage(err.message, 'error');
            resetButton();
        }
    });

    function resetButton() {
        setupButton.classList.remove('disabled');
        setupButton.innerHTML = 'Complete Setup';
    }

    function hideMessage() {
        let box = document.getElementById('setup-error-box');
        box.classList.add('d-none');
        box.classList.remove('d-flex');
    }

    function showMessage(message, icon) {
        let setupErrorBox = document.getElementById('setup-error-box');
        let setupErrorText = document.getElementById('setup-error-text');
        let setupErrorIcon = document.getElementById('setup-error-icon');
        if (icon === 'success') {
            setupErrorIcon.classList.remove('bi-x-circle-fill');
            setupErrorIcon.classList.add('bi-check-circle-fill');
        } else {
            setupErrorIcon.classList.remove('bi-check-circle-fill');
            setupErrorIcon.classList.add('bi-x-circle-fill');
        }
        setupErrorText.innerText = message;
        setupErrorBox.classList.remove('d-none');
        setupErrorBox.classList.add('d-flex');
    }
});