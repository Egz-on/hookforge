"""Session-wide test configuration, loaded by pytest before any test module.

`presentation.api.main` builds its middleware stack and the `/metrics` route once, at
import time, from `METRICS_ENABLED`. The production default is off (the endpoint must
not sit on a public listener), so the shared `app` that every test imports would have
no metrics surface, and the tests that cover it could not run.

Opting in here, before the first import of the app, gives the test process the
metrics-enabled build those tests need. It changes nothing outside the test run: the
production default stays `False`, and `tests/unit/test_settings.py` pins it. An
explicit `METRICS_ENABLED` already in the environment still wins.
"""

from __future__ import annotations

import os

os.environ.setdefault("METRICS_ENABLED", "true")
