"""Hand-written resource facade — the ergonomic surface over the raw API.

One module per SDK namespace (``events``, ``endpoints``, ``api_keys``, ``alerts``,
``deliveries``, ``analytics``, ``auth``). Each exposes a sync class and an ``Async``
class that share the request-builder and response-parser functions; only the
await-point differs.
"""
