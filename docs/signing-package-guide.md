# Release a panel, module or game

Start at [sign.modula.digital](https://sign.modula.digital/). The [interactive guide](https://sign.modula.digital/guide) has role filters. Sign in with your own account, then use the workspace menu. On a phone, open **Workspace menu** first.

## Choose a starting point

| What you have | Where to go | What to expect |
| --- | --- | --- |
| An account | [Builder Programme](https://sign.modula.digital/?tab=programme) | Create your profile, enrol and check membership. |
| A GitHub project | [My publishing](https://sign.modula.digital/?tab=publishing) | Load the product manifest and connect the repository. |
| A package and its provenance | [Packages](https://sign.modula.digital/?tab=packages) | Compare files locally. No upload or execution. |
| A job ID | [My publishing](https://sign.modula.digital/?tab=publishing) → **Release jobs** | Load the job and see which action is available. |
| An install code | [Install codes](https://sign.modula.digital/?tab=codes) | Redeem access with the product ID. |
| A verified installation | [Packages](https://sign.modula.digital/?tab=packages) → **Load installations** | Save the exact installed archive as a .tgz file. |

## Check a private React Native build

For a new checklist in **My publishing → Create a module or panel**, select **iPhone test build** and then **Build private package**. This creates a private 0.0.0 preview. Download the ZIP directly from the checked result and follow step 4 below. Switch off the option to restore your original beta version and release notes. The test copy cannot be submitted for release.

1. In **My publishing**, select the generator's `modula.product.json`. Check the publisher and product ID. A React Native import must show MPS 1.1, the SDK version, surface and declared sizes. A declarative edition uses a different runtime. Rebuild from RN source under a new version instead of relabelling it.
2. In **Packages → Check a React Native package**, choose one original `.modula` or `.tgz` file. No account data, keys or sidecar are needed for this local comparison. The checker reads the generator's regular-file ustar format in memory, up to 50 MiB compressed and 64 MiB expanded.
3. Check all three sizes and compare the package SHA-256 with an independently obtained build digest. A successful comparison alone cannot establish publisher identity, a trusted signature or eligibility for installation.
4. For a trusted development package, choose **Download iPhone test ZIP**. In Files expand the ZIP. Open **Settings → Developer → Runtime → Local RN import** in a signed-in Debug build. Select **Module** or **Panel** to match the product. Choose both `ios.jsbundle` and `ios-local-import.json` from one folder and tap **Open**. Check the first interaction, switch away and reopen. Check persistence if it uses its own settings. Choose **Uninstall** after testing. If your app offers **Developer Studio → Check a package → Test on this iPhone**, you can instead select the original `.modula` and confirm the iOS digest and permissions in the app.
5. Stop here for private RN builds. Public installation requires registry storage and a production host that accepts verified RN releases. A local import creates no Product Hub installation. Standalone tabs can be checked locally while the developer API lacks a tab product kind.

### Build directly from main

After account and product setup, use **My publishing → select product → Build from main** for an active private or beta product on a verified and configured GitHub repository. The server packages prebuilt bundles at one commit. No repository code runs on the signer. No tag or GitHub release is created.

1. Choose **Build private copy** and check the commit and SHA-256. Save the `.modula`. When available, use **Download iPhone test ZIP** for an unsigned test. This export supports private development modules and panels with a three-part numeric version, no backend and at most their own settings. It cannot export a release archive or grant additional permissions.
2. Expand **Beta from main**. Resolve each issue in the source repository and commit a new beta version. Preserve required capabilities. The current direct adapter cannot promote packages requiring additional permissions.
3. For an eligible beta, use **Check beta from main**. Verify the digest and audience, confirm identity, submit for review and follow the governed release job. A changed commit needs fresh review. Follow the separate GitHub release instructions below only for products using that source.

## 1. Prepare the account

1. Open **Security** and set up your authenticator. Save account recovery codes privately. A confirmation code goes only into the authenticator field.
2. Open **Builder Programme** and save your developer profile. Choose **Enrol in Builder Programme**. Wait for another operator to activate the membership.
3. Check your publishers. Register one only if needed. Request a namespace for your product IDs. An operator must check your ownership and verify the namespace.
4. To help a user, the configured founder opens **Accounts**, confirms identity and chooses **Find account** with the exact handle. Check the returned ID. Open **Profile** to create a missing profile with an audit reason. **Inventory** shows installed modules and permissions. Each builder still enrols personally.

## 2. Load a project

1. In **My publishing**, choose **Fill from modula.product.json or a product list**. Select one manifest or a JSON list of up to 20. The page checks the entire list before filling a form. No files are uploaded. An existing product opens under its original publisher.
2. Check the ID, publisher, display name, kind and visibility. Select **Public** explicitly for a public listing. Keep **Private** for internal testing. Choose **Create draft product** once per new product. For multiple products use **Release list** to change the selection. Save before switching. Each new draft starts private and reloading clears the list.
3. Under **Selected product**, select the correct ID. Enter the GitHub repository as `owner/repository` and the default branch. Choose **Connect source**.
4. Choose **Show proof** if needed and **Download proof file**. Commit the exact JSON to `.well-known/modula-signing-source.json` on that branch. Keep the product ID and source connection ID. Share these identifiers with the authorized operator.
5. Under **Product request**, choose **Activate**, enter a reason and select **Submit owner request**. Wait for source verification and independent activation. **Suspend** requests a pause. **Transfer ownership** requires the recipient to accept the request ID, a separate operator decision, fresh repository proof and reactivation.

### Create a list from manifests

For example, from a directory with two product folders, run the following command and choose the resulting file in **My publishing**. The combined file must fit within 512 KB. Each ID must occur once. Only identity, publisher, version and GitHub repository hints are read. The list cannot approve a release or change permissions.

```sh
jq -s '{schema:"modula.product-list.1",products:.}' notes/modula.product.json board/modula.product.json > products.json
```

### Merge the source

Review the package PR, repository rules and checks, including any required independent review. Merge the reviewed head into the intended branch using the ordinary GitHub controls. Rebuild and validate against the exact final commit after merging or adding the source proof. A change to the commit can change the archive and provenance even when the version label stays the same. Never move a released tag or reuse an existing release version for changed bytes.

## 3. Check both release files

Build and test the project using its own reviewed build instructions. A GitHub URL alone cannot build or sign a release. You need the archive containing the product manifest and adapter, plus its provenance sidecar. Keep the exact tag and commit fixed.

1. Open **Packages**. Pick the original `.tgz` (up to 50 MiB) and `<tag>.provenance.json` (up to 256 KiB).
2. Choose **Check files**. Compare product ID, version, repository, tag, full commit and SHA-256 with the build. Stop on any discrepancy. This local comparison cannot authenticate the publisher or prove the archive is safe.
3. Attach both assets to the GitHub release. A draft can stay private for preparation. GitHub must report a non-draft release with a resolvable tag before registry ingestion. A development channel remains a development channel even if the filename looks stable.
4. In **My publishing** read **Before signing**. Use **Refresh workspace** after any grant, profile or product change. The server independently checks the selected job at each controlled transition.

## 4. Review and publish

1. The operator opens **Builder governance**, confirms identity and enters the audit reason for each action. Review **Programme memberships**, **Publisher trust** and **Product decisions**. Use **Verify GitHub control proof** for the selected source. Check the owner’s exact activation request before approving.
2. The authorized grantor opens **Signing grants**, checks the publisher and grantee account IDs, chooses the appropriate authority and enters the reason. Choose **Issue bounded grant**. Standard grants run for 365 days. The first third-party trial lasts 30 days. **Load grant history** shows suspension, resumption and revocation. A grant never supplies key material to the builder.
3. The builder opens **My publishing → Release jobs → Find GitHub releases**. Choose **Use release** and **Create release job** or **Open job** if the tag already has one. Choose **Validate release** when available. Copy the job ID and refresh it until it awaits review.
4. In **Release approval**, the designated reviewer confirms identity and chooses **Load candidate**. Compare the commit, package hash, candidate digest and permission changes. Enter the evidence reference, check the review box and choose **Approve exact candidate**. To replace a stale approval, invalidate it with a reason and obtain fresh validation and review.
5. The builder chooses **Refresh job**, reads the exact release and permission changes, checks the acknowledgement and selects **Request online signature**. Wait for a verified receipt. On a missing or invalid receipt, stop.
6. Recheck the version and audience. Acknowledge again and select **Request publication**. Refresh until the job says **published**. Verify the same version appears for an eligible Product Hub user. A GitHub release alone does not publish to Product Hub.

The current founder exception covers another builder’s eligible first-party release. A founder building their own package still needs a different grantor and an independent reviewer. A proposed change has no effect on these rules.

## 5. Check the device before installation

1. Open [Packages](https://sign.modula.digital/?tab=packages). If you checked the original files, keep them selected to compare the archive, repository, commit and tag with the release. Otherwise enter the product ID and exact version under **Check a device**.
2. Select iOS, Android or Web. Enter the version of Modula on that device, such as `1.1.0`. Choose **Check package plan**. The browser sends the product ID, versions and platform. Files stay local.
3. Check the requested version and the dependencies. **Full download** assumes an empty cache. Expand **Plan and file checksums** to see the plan hash and each inner file digest. The archive hash at the top identifies the outer .tgz.
4. For a game, check the exact engine version in `distribution.dependencies`. Publish a required runtime through its own reviewed job first. For example, a game requiring Phaser `=4.2.1` needs the signed `digital.modula.runtime.phaser` release at that exact version. Register the game in Gubic and obtain catalogue review. A registry signature alone cannot make the game available.
5. A plan describes available packages for this account and host. Product Hub still checks permissions, device capabilities and entitlements during installation. A private GitHub draft or a legacy release without a package contract has no public package plan.

## 6. Install, download and test

1. For a private test, choose **Install codes**, select the product and optionally its developer release ID. Set 1–90 days and 1–1,000 uses, then choose **Create install code**. Copy it once. Share the product ID and code privately with the tester. Revocation stops new redemptions.
2. Use a second eligible account on a supported device. For invitations, choose **Redeem code** with the product ID. In Modula, open Product Hub. Verify the publisher and exact version, review permissions and install and enable the product if offered.
3. In the signing site, sign in with that same account. Choose **Packages → Load installations → Download .tgz**. The server enforces access. The browser checks the installed version, current trust and permission review, immutable archive, byte size and SHA-256, then rechecks the installation before saving. The archive is data. The site never executes it.
4. Record the device, app version, product ID, installed version, digest and actual result.

| Kind | Device acceptance |
| --- | --- |
| Panel | Open the supported surface’s panel picker, add the panel and reopen the surface. Check layout and interaction. |
| Module | Launch the installed module, make a change, close it and reopen it. Verify persistence. |
| Game | Find it in Gubic on a supported host. Start a round and check controls, pause and resume. |
| Other | Match the manifest kind and required host capabilities. Verify the declared surface on a compatible device. |

## When a step is blocked

- **Vault recovery** is founder-only. Confirm identity and refresh the report. Custodians perform recovery on the trusted Vault console. Keep key shares and Vault tokens outside the signing site. A present workload file does not prove a successful signature.
- **No release listed** means you should check the registered repository, source permissions, draft state, tag and asset names. Reuse an existing job for the same tag.
- **No grant or approval** means the required independent actors still need to act. A profile, membership, developer install code or administrator role cannot substitute.
- **No installation or missing package** means you should check the account, exact released version, supported host, access, permission review and trust state. A file download alone does not prove the host can launch it.

## Verification for maintainers

Run from the web repository with the supported Node version and Chrome installed.

```bash
npm ci
npm run typecheck
npm test
npm run check:app
npm run build:app
npm run check:web
npm run build
VITE_SIGNING_SITE=true npm run build
npm run test:signing
```

Open `/guide` at phone and desktop sizes and try the package type and role filters. Browser tests use an isolated API transport. For a live read check, inspect the signed-in account’s requests to `GET /v1/modules/installed`, `GET /v1/modules/:moduleId/installation-descriptor` and `GET /v1/registry/artifacts/:sha256`. Keep authorization headers private. The package page requires no database migration.
