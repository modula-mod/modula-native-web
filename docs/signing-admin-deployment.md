# Signing administration host

`sign.modula.digital` serves the static web shell's `/signing` route. The
GreenField API owns every authorization decision. The page holds access tokens
and TOTP setup material only in tab memory.

The signing workbench has five operator-facing areas: My publishing (the
signed-in account's profile, enrolment, products, source proofs and release
jobs), Builder governance (other accounts' membership decisions, publisher
owners, namespaces, product requests and source verification), Signing grants,
Independent release review, and Security. The first and last are available to
any signed-in account; governance and grants are presented to configured
grantors, while release review is presented to a configured approver.
The API remains the authority for every action. An operator cannot create a
developer profile or enrol on behalf of another account; an account cannot
activate its own membership, approve its own product request, grant itself
signing authority, or approve its own release.

Before deployment, require an exact reviewed web commit, the reviewed backend
issuance migration and routes, green CI, a valid certificate for the sign host,
and `https://sign.modula.digital` in the API's allowed origins. The API must
have the two separately bound grantor URLs. A founder approver principal may
be bound to the verified, strongly authenticated `modula.digital` account
after backend migration 187. Its exception permits Andrei to grant another
account and approve that account's exact first-party Modula release; self-grant
and creator/requester self-approval still fail. An independent human approver
remains a separately bound option. Keep every database and Vault credential
out of this static site.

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
operator's own device, step up, then load the account lookup, Builder governance
queue and grant history. Test profile creation and enrolment with the builder's own
session, and activation with another operator. Create a draft product, connect
and verify its GitHub source, request and decide activation, then issue a
bounded grant to an eligible non-self grantee. The human release approver must
review the exact candidate facts and digest, step up, and record their own
decision. Verify the release job, Vault runner receipt, independent
verification, publication and Product Hub installation separately. The static
workbench itself is not evidence that these production prerequisites exist.
