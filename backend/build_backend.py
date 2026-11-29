"""Builds the standalone backend (backend/dist/codementor-backend/) with PyInstaller.

Run from the backend folder with the venv active:  python build_backend.py
"""
import pathlib
import PyInstaller.__main__ as pyinstaller

here = pathlib.Path(__file__).resolve().parent
# Standard-library modules learners' programs may import. PyInstaller only bundles
# what it can see being imported, so these are listed explicitly.
learner_modules = [m for m in (here / "stdlib_for_learners.txt").read_text().split() if m]

args = [
    str(here / "run_server.py"),
    "--noconfirm", "--clean", "--onedir",
    "--name", "codementor-backend",
    "--collect-submodules", "uvicorn",
    "--collect-all", "groq",
    "--collect-submodules", "websockets",
    "--distpath", str(here / "dist"),
    "--workpath", str(here / "build_tmp"),
    "--specpath", str(here / "build_tmp"),
]
for module in learner_modules:
    args += ["--hidden-import", module]

pyinstaller.run(args)
print("\nBackend built:", here / "dist" / "codementor-backend")
