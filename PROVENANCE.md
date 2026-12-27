# Provenance

This repository was created with fresh history from a reviewed generic source
snapshot. No subtree, filter, or host-repository history was imported.

- Extraction date: `2026-11-17`
- Source repository: https://github.com/NetApp/harvest-ui
- Source commit: `6608b51f2cef62e0e33a3776c7000c1e922ec43b`
- Source path: `tools/ux-guard`
- Source tree object: `a07cfb8d0ee90168f331df35c5d805f190233ce2`

## Imported boundary

The source tree contained 42 files: the executable, generic library modules,
generic tests and helpers, hygiene script, package metadata and lockfile,
README, license, and notice. The first commit in this repository preserves
those files byte-for-byte. Later commits update public metadata and add
repository-only community and verification files.

No file outside the identified source tree was imported. Consumer-owned
configuration, catalogs, policies, targets, reviewed baselines, images,
end-to-end journeys, browser startup and configuration, trusted runners,
integration tests, workflow orchestration, acceptance classifiers, reports,
private links, and product documentation are excluded.

## Release provenance

Public npm releases are built only by `.github/workflows/release.yml` from the
verified head of protected `main`. The manual workflow requires the requested
version, `package.json`, changelog entry, and `v` tag to agree; it fails if the
npm version, tag, or release already exists.

The protected `npm` environment gates the publishing job. npm authentication
uses GitHub OIDC trusted publishing without a stored publish token. The job
repeats all checks with lifecycle scripts disabled, builds one exact tarball,
tests that tarball in a clean project, generates a CycloneDX SBOM and SHA-256
checksums, and publishes with npm provenance. That same tarball, its manifest,
SBOM, checksums, and GitHub/Sigstore attestation bundles are attached to an
immutable GitHub release.

Version `0.6.0` was produced by the temporary bootstrap path used to establish
the npm package. Version `0.6.1` is the first permanent OIDC-only release
through `.github/workflows/release.yml`; it supersedes the bootstrap artifact
and refines setup guidance and scoring/backslide documentation without changing
published schema versions. Version `0.7.0` adds the local use-case review
workflow, optional direct-route bindings, unified approval UX, and read-only
trusted-base review auditing while preserving approval, adoption, and
enforcement boundaries. Version `0.8.0` adds interface-intent and target-v3
contracts, preservation-safe review refresh, advisory rerun lifecycle markers,
three-interface evidence, semantic UI-pattern review, and revision-bound audit
handoff while retaining those activation and enforcement boundaries. Version
`0.9.0` expands that advisory contract across every successful approved Browser
journey, adds provenance-bound pattern-context coverage and broader
source-backed semantic families, and makes rerun completion fail closed when
candidate, manifest, coverage, or dependent pattern artifacts are stale.
Version `0.9.1` corrects the review presentation so active catalog authority
and adequate coverage reconciliation remain visibly distinct.
Version `0.9.2` makes manifest-bound runtime images reliably reviewable when
semantic and implementation records share one observation, serves repeated
checkpoint content by hash, and preserves metadata-only evidence when image
bytes are unavailable or invalid.
Version `0.9.3` adds fail-closed paint and composite evidence attestation,
portable collector helpers and conformance guidance, granular evidence review
and reconciliation, and independently reviewable feedback, Boolean-control,
and Table semantics without transferring superseded owner decisions.
Version `0.9.4` adds coverage-based occlusion attestation, independently
reviewable Divider structures, highlighted context rendering for thin elements,
and distinct saved intent and pattern-review revision labels without changing
audit or activation authority.
Version `0.9.5` adds capture-time identifying regions and optional control
coverage, conservative display grouping, and evidence reconciliation that
preserves owner intent while keeping unresolved approvals blocked on save.
Version `0.10.0` adds the advisory Design Rules register, native use-case
authoring and Word export, unified staged Review, and opt-in pattern style
consistency. Pattern intent, evidence acceptance, and activation stay separate.
Version `0.11.0` adds optional component contracts, audit coverage reporting,
and Chromium parity checks for an independently rendered prototype and React
reference. Existing configurations do not activate the new policy by default.

## Original Git blob manifest

The identifiers below are Git blob object IDs from the source commit.

| Source-relative path | Git blob |
| --- | --- |
| `LICENSE` | `e8e385b1c2d731f5b3e1d7c8f667fe6f10e835f9` |
| `NOTICE` | `9561bd4829eafce68e919ea5952407b8dd59584d` |
| `README.md` | `e2e111d60ad2c70b2c02e70ec7e8bbf341e6cae6` |
| `bin/ux-guard.mjs` | `3e730cc67d961b0792813c8d40c7076ae455c3c9` |
| `lib/authoritative.mjs` | `3d1bdcc4741a89959d974498249892379d0048de` |
| `lib/baselines.mjs` | `8d008e350b603a1873a24abfc19a4cae71d409b8` |
| `lib/catalog.mjs` | `d6dbb5b64297878e169c1d8984adca8478a62dee` |
| `lib/cli.mjs` | `d15283a2260e888bdd05a4a0e2bf0a5c86d48908` |
| `lib/config.mjs` | `9312eca7748e13c8d44bb6e4228dc747efaa1bca` |
| `lib/discovery.mjs` | `4263a6f3222eb1524edd869695fcd34db95a2f47` |
| `lib/journey-policy.mjs` | `e80b2fee30752aa5dfc1d378947ae2a96273a879` |
| `lib/journeys.mjs` | `f830937453a328547bf45ea2dce3e40d3beb8673` |
| `lib/observations.mjs` | `472ef740696e99a771a2b21ab461b4acdf0dbae2` |
| `lib/patterns.mjs` | `c755565e37635d62890953e31779895c158a6465` |
| `lib/playwright.mjs` | `ccc2c52647f4c44aa6f96b72e4e1ae54d870e641` |
| `lib/run-contract.mjs` | `f8e7b7c3f205cd74be580cc24d351235d2d56786` |
| `lib/shards.mjs` | `d396a4ac1f5ed338ef1b99d72209870a61117e13` |
| `lib/targets.mjs` | `73ccd0ab46c9d6e0c826b14ede6f986d52ca8126` |
| `lib/verdicts.mjs` | `107d8693b6f4eb8a77a5f68e8a00fc48455d620c` |
| `lib/visuals.mjs` | `a367d042dae0ef7b8cbdec3a576b8f55dee954e8` |
| `lib/yaml.mjs` | `6bdcc7e39f09f410f3bf062cfc925502081f0e29` |
| `package-lock.json` | `f6e534c1f37916015f13f8c219e8b43f88ec61d2` |
| `package.json` | `b9b519966765e2710fa9ee78f3655ad0c4fda749` |
| `scripts/check-product-hygiene.mjs` | `5a15cc973775b50c2ed7c980b9a853eb04a2b473` |
| `test/authoritative.test.mjs` | `c33d3cec113c3f26690e1db46b4084728d2d32d4` |
| `test/baselines.test.mjs` | `49cc3cf82dbac5182700b35456faef1dea32d5cd` |
| `test/catalog.test.mjs` | `7bc043f538683a3fcf0197efb71b3c096beed6b3` |
| `test/cli.test.mjs` | `51e5148ccb33031b30a2945e04bf08678765892c` |
| `test/contract-helpers.mjs` | `f8af7eeca4fdf6532a9daddaabaf991db673d5e2` |
| `test/discovery.test.mjs` | `daca121141a9fa0a14d60ef82c90e20b651620d5` |
| `test/helpers.mjs` | `c04fe852bcec69ba9dae135b51daa937309a642e` |
| `test/hygiene.test.mjs` | `087db8a6ab40d85b8ce896215a4c4339f5e41354` |
| `test/journey-policy.test.mjs` | `0461f004ae13a8bcc7960d4a0104dd1a45fad359` |
| `test/journeys.test.mjs` | `5f540bb80b50611e7a8a070bf0bfb3faca2f7dc1` |
| `test/patterns.test.mjs` | `ad9506b2bc4c8b32313c15abc9219ad5d6a80b8c` |
| `test/playwright.test.mjs` | `61972b436457ed21cb2d9f987e864348c9c6675d` |
| `test/run-contract.test.mjs` | `feafb0061403736dcf56d06ada218f7088c5b597` |
| `test/shards.test.mjs` | `ed17e5089e8b3a10ac726f5370f79e07d0d35301` |
| `test/targets.test.mjs` | `9ef82445b98c751ec686adef9b63f1b18c3cf430` |
| `test/verdicts.test.mjs` | `15c4789c637d663a79ead988bdb3fadf85f87f07` |
| `test/visuals.test.mjs` | `4c913d5f43887af1e071fe3e25383e2b202c0afe` |
| `test/yaml.test.mjs` | `e059d07403ca37769861453384326109f390ee44` |
