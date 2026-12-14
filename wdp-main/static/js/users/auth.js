// Requires SSL/HTTPS to work properly in production. Currently works because there's a built-in Web Crypto API and Clipboard API exception for localhost

let view = "login";

function switchView(viewName) {
    let loginView = document.getElementById('login-view');
    let registerView = document.getElementById('register-view');
    let url = new URL(window.location);


    if (viewName === 'register') {
        loginView.classList.add('d-none');
        registerView.classList.remove('d-none');
        view = "register";
    } else {
        registerView.classList.add('d-none');
        loginView.classList.remove('d-none');
        view = "login";
    }

    url.searchParams.set('type', view);
    history.replaceState(null, '', url);
}

function resetInput(field, type) {
    document.getElementById(field)?.classList.remove('error');
    if (type === 'register') {
        let errorBox = document?.getElementById('register-error-box');
        if (!errorBox)
            return;
        errorBox.classList.remove('d-flex');
        errorBox.classList.add('d-none');
    } else {
        let errorBox = document?.getElementById('login-error-box');
        if (!errorBox)
            return;
        errorBox.classList.remove('d-flex');
        errorBox.classList.add('d-none');
    }
}

function generateSupportId() {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let result = "";

    for (let i = 0; i < 8; i++) {
        let randomIndex = Math.floor(Math.random() * chars.length);
        result += chars.charAt(randomIndex);
    }

    return result.slice(0, 4) + '-' + result.slice(4);
}

document.addEventListener('DOMContentLoaded', () => {
    let params = new URLSearchParams(window.location.search);
    let type = params.get('type');
    if (type === 'register')
        switchView('register');
    else
        switchView('login');

    let tempMsg = sessionStorage.getItem('temp_auth_message');
    if (tempMsg) {
        let alertDiv = document.createElement('div');
        alertDiv.className = 'alert alert-danger alert-dismissible fade show rounded-0 mb-0 shadow-sm border-0 border-bottom border-danger sticky-top';
        alertDiv.role = 'alert';
        alertDiv.style.zIndex = '9999';

        let container = document.createElement('div');
        container.className = 'container d-flex align-items-center justify-content-center';

        let icon = document.createElement('i');
        icon.className = 'bi bi-exclamation-circle-fill me-2 fs-5';

        let tn = document.createTextNode(tempMsg);

        let btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-close';
        btn.setAttribute('data-bs-dismiss', 'alert');
        btn.setAttribute('aria-label', 'Close');

        container.appendChild(icon);
        container.appendChild(tn);
        container.appendChild(btn);

        alertDiv.appendChild(container);

        document.body.prepend(alertDiv);
        sessionStorage.removeItem('temp_auth_message');
    }

    let loginButton = document.getElementById('login-button');
    let loginForm = document.getElementById('login-form');
    let registerButton = document.getElementById('register-button');
    let registerForm = document.getElementById('register-form');
    let recoveryCodeEl = document.getElementById('recovery-code');
    let supportIdEl = document.getElementById('support-id');
    let recoveryCodeTooltip = new bootstrap.Tooltip(recoveryCodeEl);
    let supportIdTooltip = new bootstrap.Tooltip(supportIdEl);
    recoveryCodeEl.addEventListener('click', async () => {
        let value = recoveryCodeEl.textContent.trim();
        try {
            await navigator.clipboard.writeText(value);
            recoveryCodeTooltip.setContent({
                '.tooltip-inner': 'Copied!'
            });

            recoveryCodeTooltip.show();
            setTimeout(() => {
                recoveryCodeTooltip.setContent({
                    '.tooltip-inner': 'Click to copy to clipboard'
                });
            }, 1250);
        } catch (err) {
            console.log(`Copy error: ${err}`);
            return;
        }
    });

    supportIdEl.addEventListener('click', async () => {
        let value = supportIdEl.textContent.trim();
        try {
            await navigator.clipboard.writeText(value);
            supportIdTooltip.setContent({
                '.tooltip-inner': 'Copied!'
            });

            supportIdTooltip.show();
            setTimeout(() => {
                supportIdTooltip.setContent({
                    '.tooltip-inner': 'Click to copy to clipboard'
                });
            }, 1250);
        } catch (err) {
            console.log(`Copy error: ${err}`);
            return;
        }
    });

    loginForm.addEventListener('input', (e) => {
        if (e.target.tagName === 'INPUT')
            resetInput(e.target.id, 'login');
    });
    registerForm.addEventListener('input', (e) => {
        if (e.target.tagName === 'INPUT')
            resetInput(e.target.id, 'register');
    });

    document.addEventListener('keyup', (e) => {
        if (e.key === 'Enter') {
            if (view === 'register') {
                registerButton.click();
                return;
            }
            loginButton.click();
        }
    })

    loginButton.addEventListener('click', async (e) => {
        e.preventDefault();
        loginButton.classList.add('disabled');
        loginButton.innerText = 'Loading...';

        let emailEl = document.getElementById('login-email');
        let passwordEl = document.getElementById('login-password');
        let rememberMe = document.getElementById('login-rememberme').checked;
        let email = emailEl.value;
        let password = passwordEl.value;

        if (!email || !password) {
            if (!email)
                emailEl.classList.add('error');
            if (!password)
                passwordEl.classList.add('error');
            showMessage('login', "You are missing required fields.", 'error');
            loginButton.classList.remove('disabled');
            loginButton.innerText = 'Login';
            return;
        }

        try {
            let blindEmail = await hashSHA256(email);
            if (blindEmail.length !== 64) {
                showMessage('login', "Your email hash must be 64 characters.", 'error');
                loginButton.classList.remove('disabled');
                loginButton.innerText = 'Login';
                return;
            }
            let passwordToken = await hashSHA256(password + email);

            let response = await fetch('/api/users/auth', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email_blind_index: blindEmail,
                    password: passwordToken,
                    rememberMe: rememberMe
                })
            });

            let result = await response.json()
            if (!response.ok) {
                showMessage('login', result.error, 'error');
                loginButton.classList.remove('disabled');
                loginButton.innerText = 'Login';
                return;
            }
            showMessage('login', 'Successful login. Decrypting your data...', 'success');
            let saltBytes = hexToArrayBuffer(result.kdf_salt_primary);
            let vaultBytes = hexToArrayBuffer(result.encrypted_private_key_primary);
            let profileBytes = hexToArrayBuffer(result.encrypted_profile_blob);

            let unlockingKey = await deriveKey(password, saltBytes);
            let privateKeyBuffer = await decryptAES(unlockingKey, vaultBytes);

            let privateKey = await window.crypto.subtle.importKey("pkcs8", privateKeyBuffer, {
                name: "RSA-OAEP",
                hash: "SHA-256"
            }, true, ["decrypt"]);
            let decryptedProfileBuf = await window.crypto.subtle.decrypt({ name: "RSA-OAEP" }, privateKey, profileBytes);
            let profileRaw = new TextDecoder().decode(decryptedProfileBuf);
            let profileData = JSON.parse(profileRaw);
            let currentUser = {
                user_id: result.user_id,
                role: result.role,
                name: profileData.name,
                email: profileData.email
            };
            if (rememberMe) {
                sessionStorage.clear();
                localStorage.setItem('user_id', result.user_id);
                localStorage.setItem('role', result.role);
                localStorage.setItem('name', profileData.name);
            } else {
                localStorage.clear();
                sessionStorage.setItem('user_id', result.user_id);
                sessionStorage.setItem('role', result.role);
                sessionStorage.setItem('name', profileData.name);
            }

            window.location.href = "/"
        } catch (err) {
            console.error(err);
            showMessage('login', err.message, 'error');
            loginButton.classList.remove('disabled');
            loginButton.innerText = 'Login';
        }
    });

    registerButton.addEventListener('click', async (e) => {
        e.preventDefault();

        registerButton.classList.add('disabled');
        registerButton.innerText = 'Loading...';
        let nameEl = document.getElementById('registration-name');
        let name = nameEl.value;
        let emailEl = document.getElementById('registration-email');
        let email = emailEl.value;
        let passwordEl = document.getElementById('registration-password');
        let password = passwordEl.value;
        let confirmPasswordEl = document.getElementById('registration-confirm-password');
        let confirmPassword = confirmPasswordEl.value;

        if (name.length > 100) {
            nameEl.classList.add('error');
            showMessage('register', "Your name cannot be greater than 100 characters.", 'error');
        }

        if (password !== confirmPassword) {
            passwordEl.classList.add('error');
            confirmPasswordEl.classList.add('error');
            showMessage('register', "Your passwords do not match.", 'error');
            registerButton.classList.remove('disabled');
            registerButton.innerText = 'Register';
            return;
        }

        if (!name || !email || !password || !confirmPassword) {
            if (!name)
                nameEl.classList.add('error');
            if (!email)
                emailEl.classList.add('error');
            if (!password)
                passwordEl.classList.add('error');
            if (!confirmPassword)
                confirmPasswordEl.classList.add('error');
            showMessage('register', "You are missing required fields.", 'error');
            registerButton.classList.remove('disabled');
            registerButton.innerText = 'Register';
            return;
        }
        let keyPair = await generateIdentity();
        let privateKeyBuffer = await window.crypto.subtle.exportKey("pkcs8", keyPair.privateKey);

        // Create Primary Vault
        let saltPrimary = window.crypto.getRandomValues(new Uint8Array(16));
        let passwordKey = await deriveKey(password, saltPrimary);
        let encryptedPrivateKeyPrimary = await encryptAES(passwordKey, privateKeyBuffer);

        // Create Recovery Vault
        let saltRecovery = window.crypto.getRandomValues(new Uint8Array(16));
        let recoveryCode = generateRecoveryCode()
        let recoveryKey = await deriveKey(recoveryCode, saltRecovery);
        let encryptedPrivateKeyRecovery = await encryptAES(recoveryKey, privateKeyBuffer);

        let profileData = JSON.stringify({ name, email });
        let profileBuffer = new TextEncoder().encode(profileData);

        let encryptedProfileBlob = await window.crypto.subtle.encrypt({ name: "RSA-OAEP" }, keyPair.publicKey, profileBuffer)

        let blindEmail = await hashSHA256(email);
        if (blindEmail.length !== 64) {
            showMessage('register', "Your email hash must be 64 characters.", 'error');
            registerButton.classList.remove('disabled');
            registerButton.innerText = 'Register';
            return;
        }
        if (password.length <= 8) {
            showMessage('register', "Your password should be greater than 8 characters.", 'error');
            registerButton.classList.remove('disabled');
            registerButton.innerText = 'Register';
            return;
        }
        let passwordToken = await hashSHA256(password + email) // Salt password with email

        let spkiBuffer = await window.crypto.subtle.exportKey("spki", keyPair.publicKey);
        let exportedPublicKey = `-----BEGIN PUBLIC KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(spkiBuffer)))}\n-----END PUBLIC KEY-----`;

        let supportId = generateSupportId();
        let payload = {
            email_blind_index: blindEmail,
            password: passwordToken,
            public_key: exportedPublicKey,
            encrypted_private_key_primary: arrayBufferToHex(encryptedPrivateKeyPrimary),
            kdf_salt_primary: arrayBufferToHex(saltPrimary),
            encrypted_private_key_recovery: arrayBufferToHex(encryptedPrivateKeyRecovery),
            kdf_salt_recovery: arrayBufferToHex(saltRecovery),
            encrypted_profile_blob: arrayBufferToHex(encryptedProfileBlob),
            support_id: supportId
        }

        let response = await fetch('/api/users', {
            method: 'POST',
            body: JSON.stringify(payload),
            headers: { 'Content-Type': 'application/json' }
        });

        let result = await response.json()
        if (response.ok) {
            if (result.new_support_id)
                supportId = result.new_support_id;
            document.getElementById('recovery-code').textContent = recoveryCode;
            document.getElementById('support-id').textContent = supportId;
            let modal = new bootstrap.Modal(document.getElementById('recoveryCodeModal'));
            modal.show();
        } else {
            showMessage('register', "Error: " + result.error, 'error');
        }
        registerButton.classList.remove('disabled');
        registerButton.innerText = 'Register';
    })

    function showMessage(type, message, icon) {
        if (type === 'register') {
            let registerErrorBox = document.getElementById('register-error-box');
            let registerErrorText = document.getElementById('register-error-text');
            let registerErrorIcon = document.getElementById('register-error-icon');
            if (icon === 'success') {
                registerErrorIcon.classList.remove('bi-x-circle-fill');
                registerErrorIcon.classList.add('bi-check-circle-fill');
            } else {
                registerErrorIcon.classList.remove('bi-check-circle-fill');
                registerErrorIcon.classList.add('bi-x-circle-fill');
            }
            registerErrorText.innerText = message;
            registerErrorBox.classList.remove('d-none');
            registerErrorBox.classList.add('d-flex');
        } else {
            let loginErrorBox = document.getElementById('login-error-box');
            let loginErrorText = document.getElementById('login-error-text');
            let loginErrorIcon = document.getElementById('login-error-icon');
            if (icon === 'success') {
                loginErrorIcon.classList.remove('bi-x-circle-fill');
                loginErrorIcon.classList.add('bi-check-circle-fill');
            } else {
                loginErrorIcon.classList.remove('bi-check-circle-fill');
                loginErrorIcon.classList.add('bi-x-circle-fill');
            }
            loginErrorText.innerText = message;
            loginErrorBox.classList.remove('d-none');
            loginErrorBox.classList.add('d-flex');
        }
    }
});