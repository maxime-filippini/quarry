"""Puts services/processing/src on sys.path, so the generated package imports
without installing the processing project. Run with:

    uvx --python 3.14 --with pydantic --with polars pytest packages/codegen/test/python
"""

import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(REPO_ROOT / "services" / "processing" / "src"))
