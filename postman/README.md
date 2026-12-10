# Postman collection

`hookforge.postman_collection.json` is **generated** from the exported
[`../openapi.json`](../openapi.json) (via `openapi-to-postmanv2`) — not hand-written — so
it can never disagree with the API.

## Use it

1. Import both files into Postman:
   - `hookforge.postman_collection.json` — the requests
   - `hookforge.postman_environment.json` — the environment
2. Select the **Hookforge (local)** environment and set `api_key` to a key from
   `POST /api/v1/api-keys` (and `base_url` if you're not on `http://localhost:8000`).

Every request inherits `Authorization: ApiKey {{api_key}}`. The public routes (the
`auth` token routes, `invitations/accept`, `health`, `readyz`) ignore it; JWT-only
routes (`auth/me`, `deliveries/{id}/replay`, and the workspace-management surface
under `workspaces/{workspace_id}/` — members, invitations, audit-logs) reject API
keys with 403 and need a Bearer token instead — set the Authorization on those
requests to `Bearer <access_token>`.

## Regenerate

After the contract changes (`uv run python scripts/export_openapi.py`):

```bash
npx --package=openapi-to-postmanv2 openapi2postmanv2 \
  -s openapi.json -o postman/hookforge.postman_collection.json -p
# then re-apply the post-processing: rename {{baseUrl}} → {{base_url}} everywhere,
# reset the collection variables (base_url = http://localhost:8000, api_key = ""),
# and restore the collection-level ApiKey auth (Authorization: ApiKey {{api_key}})
```
