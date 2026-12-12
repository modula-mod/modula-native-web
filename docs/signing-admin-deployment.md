# Signing administration host

`sign.modula.digital` serves the static web shell's `/signing` route. The
GreenField API owns every authorization decision. The page holds access tokens
and TOTP setup material only in tab memory.

Before deployment, require an exact reviewed web commit, the reviewed backend
issuance migration and routes, green CI, a valid certificate for the sign host,
and `https://sign.modula.digital` in the API's allowed origins. The API must
have the two separately bound grantor URLs. The independent approver URL and
account ID remain unset until that person has a verified email, strong auth,
and a separately reviewed principal binding. Do not copy any database or Vault
credential into this static site.

Run the host deployment from a clean checkout at the exact reviewed commit:

```bash
ops/deploy-signing-admin.sh <reviewed-exact-commit-sha>
```

The script rebuilds and checks the site, generates a content security policy
for its inline bootstrap scripts, publishes an immutable release directory,
tests nginx, and verifies HTTPS. It keeps the previous release for rollback.
It replaces the existing maintenance vhost in place, restores it on failure,
and refuses duplicate sign host configurations.
The HTTP vhost only redirects to HTTPS, apart from the ACME challenge path.

Browser acceptance: open `https://sign.modula.digital`, confirm the HTTPS
redirect and CSP, sign in with an operator account, enroll TOTP on that
operator's own device, step up, then load grant history. A second operator
must issue a bounded grant to an eligible non-self grantee. The human release
approver must review the exact candidate facts and digest, step up, and record
their own decision. Verify the release job, runner receipt, independent
verification, publication and Product Hub installation separately.
