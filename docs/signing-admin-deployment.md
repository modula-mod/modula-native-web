# Signing administration host

The signing build serves `https://sign.modula.digital/` directly. Use
`/accounts` to manage a handle and `/guide` for the step-by-step instructions.
Old `/signing` bookmarks redirect and preserve the selected tab. The default
build keeps the platform homepage on the main web app.

## Create a developer profile

1. Sign in with the configured founder account and open **Accounts**.
2. Enter a fresh authenticator code and press **Confirm identity**.
3. Enter the full handle, press **Find account** and check the returned account ID.
4. Open **Profile**, choose a display name and enter an audit reason of 8–500
   characters. Confirm **Create developer profile** for the selected handle.
5. The developer can edit this profile under [Builder Programme](https://sign.modula.digital/?tab=programme). They must
   submit their own programme enrolment. An operator can then review it under
   **Membership**. Publisher ownership and signing grants are separate actions.

The API requires recent strong authentication and checks the configured
founder ID, active handle and target. The creation action cannot replace an
existing profile. The founder can view installed modules and permissions in
**Inventory**. The account holder controls per-installation decisions.

**Install codes** lets developers invite testers for a product or a specific
developer release. A code is shown once and can be redeemed by 1–1,000
accounts within 1–90 days. Expiration and revocation stop new redemptions.
Existing install grants remain in effect. Codes cannot authorize signing.

## Enrol and prepare a publisher

Open **Join the Builder Programme** on the sign-in page or **Builder Programme**
in the workspace. Save a display name and choose **Enrol in Builder Programme**.
Pending applicants can refresh their status. Active builders see **Manage products
and releases**. Operators review other accounts in **Builder governance**.

Check **Publishers** for an existing link before registering a publisher.
Request a namespace for that publisher and wait for independent verification.
**Organisations** shows roles, pending invitations and organisation creation.
These actions do not issue signing grants.

## Prepare a product from GitHub

1. In **My publishing**, choose the product's `modula.product.json` in
   **Products and source control**. The browser reads it locally and fills
   the draft form for a publisher you own. Review the ID, kind, name and
   private visibility before creating a draft. If the ID already exists,
   check the selected product instead.
2. Check the repository and branch, then connect the source. Commit the
   displayed control proof to the selected branch. A separate operator
   must verify it and decide the owner's activation request.
3. Use **Find GitHub releases** for the selected product. A private draft
   can stay in GitHub during testing. The console only offers to use a
   non-draft release with a package and matching provenance filename.
4. Choose **Use release**, confirm the tag and create a release job. The
   server independently verifies package bytes and release metadata before
   approval. An imported file alone has no authority to sign or publish.

## Verification

Run the following from the repository root with Chrome available. Set
`CHROME_BIN` if it is outside `/usr/bin/google-chrome`. Run the Svelte checks
and builds sequentially because they share generated files.

```bash
npm ci
npm run typecheck
npm test
npm run check:web
npm run build
VITE_SIGNING_SITE=true npm run build
npm run test:signing
```

The Chrome tests load the static bundle and intercept the API inside the
browser. Backend authorization is covered separately by the GreenField
signing lifecycle integration tests. Production requires the account lookup
and `POST /v1/admin/developer/accounts/:accountId/profile` routes.

## Deployment

Before deployment, require an exact reviewed web commit, the reviewed backend
issuance migration and routes, green CI, a valid certificate for the sign host,
and `https://sign.modula.digital` in the API's allowed origins. The API must
have the two separately bound grantor URLs. A founder approver principal may
be bound to the verified, strongly authenticated `modula.digital` account
after backend migration 187. Its exception permits Andrei to grant another
account and approve that account's exact first-party Modula release. Self-grant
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

For browser acceptance, open `https://sign.modula.digital`, verify that HTTPS serves the homepage
with status 200 and a content security policy, sign in with an operator account, enroll TOTP on that
operator's own device, step up, then load the account lookup, Builder governance
queue and grant history. Test profile creation and enrolment with the builder's own
session, and activation with another operator. Create a draft product, connect
and verify its GitHub source, request and decide activation, then issue a
bounded grant to an eligible non-self grantee. The human release approver must
review the exact candidate facts and digest, step up, and record their own
decision. Verify the release job, Vault runner receipt, independent
verification, publication and Product Hub installation separately. Record evidence for each production step separately.
