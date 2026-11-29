"""
Entry point for the packaged (PyInstaller) backend.

Two jobs, both through the same program:
  run_server.py                     -> start the API server on 127.0.0.1:8000
  run_server.py --run-script FILE   -> run a learner's script with the bundled
                                       Python (used by /execute and /tutor, so the
                                       installed app does not need Python installed)
"""
import os
import sys
import traceback


def run_script(script: str) -> None:
    sys.path.insert(0, os.path.dirname(os.path.abspath(script)))
    with open(script, encoding="utf-8") as f:
        source = f.read()
    namespace = {"__name__": "__main__", "__file__": script}
    try:
        compiled = compile(source, script, "exec")
        exec(compiled, namespace)
    except SystemExit:
        raise
    except BaseException as exc:  # noqa: BLE001 - mirror what `python script.py` prints
        tb = None if isinstance(exc, SyntaxError) else exc.__traceback__
        if tb is not None:
            tb = tb.tb_next  # drop this wrapper's own frame so line numbers match the learner's file
        traceback.print_exception(type(exc), exc, tb)
        sys.exit(1)


if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "--run-script":
        script_path = sys.argv[2]
        sys.argv = [script_path] + sys.argv[3:]
        run_script(script_path)
    else:
        import uvicorn
        from main import app

        uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("CODEMENTOR_PORT", "8000")), log_level="info")
