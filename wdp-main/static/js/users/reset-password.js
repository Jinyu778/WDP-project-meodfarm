document.addEventListener('DOMContentLoaded', () => {
    let recoveryInput = document.getElementById("rp-recoverycode");

    recoveryInput.addEventListener("input", function (e) {
        let value = e.target.value.toUpperCase();

        value = value.replace(/[^A-Z0-9]/g, "");
        value = value.replace(/[I1O0]/g, "");
        value = value.slice(0, 16);

        e.target.value = value.match(/.{1,4}/g)?.join("-") || "";
    });

    let state = {
        email: null,
        emailBlindIndex: null,
        serverData: null,
        privateKeyBuffer: null
    };
    let steps = {
        1: document.getElementById('step-1-email'),
        2: document.getElementById('step-2-code'),
        3: document.getElementById('step-3-password')
    };
    let progressBar = document.getElementById('reset-progress');

    document.getElementById('form-step-1').addEventListener('submit', async (e) => {
        e.preventDefault();
        setLoading(1, true);

        let emailInput = document.getElementById('rp-email').value.trim().toLowerCase();

        try {
            let blindIndex = await hashSHA256(emailInput);
            let response = await fetch('/api/users/recovery-lookup', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email_blind_index: blindIndex })
            });

            if (!response.ok) {
                showMessage('No account with that email was found.', 'error');
                return;
            }

            state.email = emailInput;
            state.emailBlindIndex = blindIndex;
            state.serverData = await response.json();
            goToStep(2);
        } catch (err) {
            showMessage(err.message, 'error');
        } finally {
            setLoading(1, false);
        }
    });

    document.getElementById('form-step-2').addEventListener('submit', async (e) => {
        e.preventDefault();
        setLoading(2, true);
        hideMessage();

        const codeInput = document.getElementById('rp-recoverycode').value.trim();

        try {
            const saltRecovery = hexToArrayBuffer(state.serverData.kdf_salt_recovery);
            const vaultRecovery = hexToArrayBuffer(state.serverData.encrypted_private_key_recovery);
            const recoveryKey = await deriveKey(codeInput, saltRecovery);
            try {
                state.privateKeyBuffer = await decryptAES(recoveryKey, vaultRecovery);
            } catch (cryptoErr) {
                throw new Error("Invalid Recovery Code. Please try again.");
            }

            goToStep(3);

        } catch (err) {
            showMessage(err.message, 'error');
        } finally {
            setLoading(2, false);
        }
    });

    document.getElementById('form-step-3').addEventListener('submit', async (e) => {
        e.preventDefault();
        setLoading(3, true);
        hideMessage();

        const pass = document.getElementById('rp-newpassword').value;
        const confirm = document.getElementById('rp-confirm').value;

        if (pass !== confirm) {
            showMessage("Passwords do not match.", 'error');
            setLoading(3, false);
            return;
        }

        try {
            const newSalt = crypto.getRandomValues(new Uint8Array(16));
            const newKey = await deriveKey(pass, newSalt);

            const newVault = await encryptAES(newKey, state.privateKeyBuffer);
            const newAuthToken = await hashSHA256(pass + state.email);
            const newRecoveryCode = generateRecoveryCode();
            const newRecoverySalt = crypto.getRandomValues(new Uint8Array(16));
            const newRecoveryKey = await deriveKey(newRecoveryCode, newRecoverySalt);
            const newRecoveryVault = await encryptAES(newRecoveryKey, state.privateKeyBuffer);

            const payload = {
                email_blind_index: state.emailBlindIndex,
                new_password: newAuthToken,
                encrypted_private_key_primary: arrayBufferToHex(newVault),
                kdf_salt_primary: arrayBufferToHex(newSalt),
                encrypted_private_key_recovery: arrayBufferToHex(newRecoveryVault),
                kdf_salt_recovery: arrayBufferToHex(newRecoverySalt)
            };

            const response = await fetch('/api/users/reset-password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (!response.ok) throw new Error("Server update failed.");
            document.getElementById('new-recovery-code-display').innerText = newRecoveryCode;
            const modal = new bootstrap.Modal(document.getElementById('recovery-code-modal'));
            modal.show();

        } catch (err) {
            showMessage(err.message, 'error');
        } finally {
            setLoading(3, false);
        }
    });

    function goToStep(stepNum) {
        Object.values(steps).forEach(el => el.classList.add('d-none'));
        steps[stepNum].classList.remove('d-none');
        progressBar.style.width = `${stepNum * 33}%`;
    }

    function setLoading(step, isLoading) {
        const btn = document.getElementById(`btn-step-${step}`);
        btn.disabled = isLoading;
        btn.innerText = isLoading ? "Processing..." :
            (step === 1 ? "Find Account" : step === 2 ? "Verify Code" : "Reset Password");
    }
})

function generateRecoveryCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let result = "";
    for (let i = 0; i < 16; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result.match(/.{1,4}/g).join("-");
}

function copyRecoveryCode() {
    const code = document.getElementById('new-recovery-code-display').innerText;
    navigator.clipboard.writeText(code).then(() => {
        const btn = document.querySelector('#recovery-code-modal button[onclick="copyRecoveryCode()"]');
        const originalHtml = btn.innerHTML;
        btn.innerHTML = '<i class="bi bi-check2"></i> Copied!';
        setTimeout(() => btn.innerHTML = originalHtml, 2000);
    });
}

function completeReset() {
    window.location.href = "/auth?type=login";
}

function showMessage(message, icon, timeout = -1) {
    let resetPWErrorBox = document.getElementById('rp-error-box');
    let resetPWErrorText = document.getElementById('rp-error-text');
    let resetPWErrorIcon = document.getElementById('rp-error-icon');
    if (icon === 'success') {
        resetPWErrorIcon.classList.remove('bi-x-circle-fill');
        resetPWErrorIcon.classList.add('bi-check-circle-fill');
    } else {
        resetPWErrorIcon.classList.remove('bi-check-circle-fill');
        resetPWErrorIcon.classList.add('bi-x-circle-fill');
    }
    resetPWErrorText.innerText = message;
    resetPWErrorBox.classList.remove('d-none');
    resetPWErrorBox.classList.add('d-flex');

    if (timeout > 0) {
        setTimeout(() => {
            resetPWErrorBox.classList.add('d-none');
            resetPWErrorBox.classList.remove('d-flex');
        }, timeout);
    }
}

function hideMessage() {
    let resetPWErrorBox = document.getElementById('rp-error-box');
    resetPWErrorBox.classList.add('d-none');
    resetPWErrorBox.classList.remove('d-flex');
}