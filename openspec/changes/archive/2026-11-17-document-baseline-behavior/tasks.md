# Tasks

## 1. Verify against the code

- [x] 1.1 webhook-delivery: dispatch_event.py, process_delivery.py, message_delivery.py, endpoint repository breaker, replay_delivery.py, signature_service.py (read during Stage A audit and M7)
- [x] 1.2 tenancy-authz: presentation/dependencies/auth.py, rbac.py, workspace_member.py, rate_limit.py
- [x] 1.3 egress-security: ssrf_policy.py, webhook_url_guard.py, httpx_webhook_sender.py, config/settings.py (HttpSettings)

## 2. Validate and record

- [x] 2.1 `task spec:validate` passes in strict mode
- [x] 2.2 Archive into openspec/specs/ so the baseline becomes the source of truth (reviewed by the PO with the M7 PR)
