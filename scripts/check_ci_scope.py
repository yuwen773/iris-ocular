#!/usr/bin/env python3
"""Decide which faces of the repository a change touches, so CI can shrink to them.

Every pull request used to run all 25 jobs: a one-line docs fix cost the same
33 runner-minutes as a schema rewrite. This script is the single place that
answers "what did this change actually touch", and `verify.yml` turns its answer
into job-level `if:` conditions.

Two properties matter more than anything else here, because getting them wrong
either blocks every merge or silently drops a gate:

1. **Fail-safe, not fail-open.** The outputs are *suppression* flags
   (`skip_web=true`). A job runs unless its flag is exactly `true`. If this
   script crashes, the workflow step fails, the output is empty, and every job
   runs — exactly today's behaviour. The opposite polarity (run flags) would let
   one lost output silently disable a gate.
2. **Unknown means everything.** A path that matches no rule turns off all
   suppression. Adding `newservice/` without teaching this script must never
   reduce coverage.

Job-level `if:` is deliberate: GitHub treats a skipped required check as
passing, but a workflow that never runs leaves every required check stuck at
`Expected` and blocks the merge forever. Filtering at the workflow's `paths:`
would do exactly that.

Both change events shrink, with different bases:

* `pull_request` — base is the pull request's base tip, head is the merge
  commit GitHub checked out, so the diff is exactly the pull request.
* `push` to master — base is `github.event.before`, head is the pushed commit.
  Every merge already ran the same content as a pull request, so re-running the
  full suite on the resulting master push proves nothing new and costs another
  35 runner-minutes. That is why the two bases are the only difference.

Anything else (schedule, dispatch, an unknown event) deliberately emits no
flags, which means "run everything": a manual dispatch is how you ask for a
full run.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys

# Everything a job can depend on. `docs` is absent on purpose: docs-contract
# always runs, and it is the job that runs this script's own self-tests.
FACES = (
    "java", "schema", "engine", "web", "frontend", "miniapp", "algorithm", "docker",
    "proto", "collaboration", "news_contract", "news_worker", "dependencies", "ci",
)

DEPENDENCY_INPUTS = {
    "pom.xml",
    "web/package.json",
    "web/package-lock.json",
    "miniapp/package.json",
    "miniapp/package-lock.json",
    "algorithm/requirements.txt",
    "algorithm/requirements-p1.txt",
    "news-worker/pyproject.toml",
    "news-worker/uv.lock",
}

# Path prefixes that touch a face. Order matters: the first entry that matches
# wins, so narrower prefixes must come before the broader ones they live under.
RULES = (
    # A change to the gate machinery re-earns the whole suite. `scripts/tests/`
    # holds the self-tests for both the gates and the Docker harness, so it is
    # grouped with `ci` rather than with `docker`.
    (".github/", "ci"),
    ("scripts/tests/", "ci"),
    ("scripts/check_", "ci"),
    ("scripts/verify", "ci"),
    ("scripts/dev-servers.sh", "ci"),
    ("scripts/worktree-hygiene.sh", "ci"),
    ("scripts/docker-test-resources.sh", "ci"),
    # Database bootstrap and migration tooling: what every DB job connects to.
    ("scripts/postgresql/", "schema"),
    ("scripts/migration/", "schema"),
    ("src/main/resources/db/", "schema"),
    # Shared container harness: image pins, lifecycle, teardown.
    ("scripts/lib/", "docker"),
    ("docker-compose.yml", "docker"),
    ("Dockerfile", "docker"),
    # Everything else under scripts/ is a CI helper (the default case).
    ("scripts/", "ci"),
    ("src/main/proto/", "proto"),
    ("src/main/java/com/csust/eyediagnosis/collaboration/CollaborationEvents.java", "collaboration"),
    ("src/main/java/com/csust/eyediagnosis/collaboration/CollaborationRunService.java", "collaboration"),
    ("src/main/java/com/csust/eyediagnosis/config/JsonConfig.java", "collaboration"),
    ("src/main/java/com/csust/eyediagnosis/controller/CollaborationRunController.java", "collaboration"),
    ("src/", "java"),
    ("pom.xml", "java"),
    ("web/", "web"),
    ("frontend/", "frontend"),
    ("miniapp/", "miniapp"),
    ("algorithm/", "algorithm"),
    ("contracts/news/", "news_contract"),
    ("news-worker/", "news_worker"),
    ("docs/", "docs"),
)

# Shared files can have consumers outside their own directory.
IMPLIES = {
    "schema": ("java",),
    "proto": ("java", "algorithm"),
    "collaboration": ("java",),
    "news_contract": ("java", "news_worker"),
}


def face_of(path: str) -> str | None:
    """Return the face a path belongs to, or None when no rule claims it."""
    for prefix, face in RULES:
        if path == prefix or path.startswith(prefix):
            return face
    if path.endswith(".md"):
        return "docs"
    return None


def classify(paths: list[str]) -> dict[str, bool]:
    """Return the set of faces touched. An unclaimed path means 'all of them'."""
    faces: set[str] = set()
    for path in paths:
        path = path.strip()
        if not path:
            continue
        face = face_of(path)
        if face is None:
            # Fail-safe: an unrecognised path is the same as a gate change.
            return {name: True for name in FACES}
        faces.add(face)
        if path in DEPENDENCY_INPUTS:
            faces.add("dependencies")
    # A gate change re-earns everything.
    if "ci" in faces:
        return {name: True for name in FACES}
    # `pom.xml` carries the Flyway version and the PostgreSQL driver, so the
    # migration chain's behaviour depends on it even when no source file changed.
    # That is why the migration gate follows `engine` as well as `schema`.
    if any(path.strip() == "pom.xml" for path in paths):
        faces.add("engine")
    for face in list(faces):
        faces.update(IMPLIES.get(face, ()))
    return {name: name in faces for name in FACES}


def suppression(faces: dict[str, bool]) -> dict[str, str]:
    """Turn touched faces into the `skip_*` flags the workflow consumes."""
    web_or_miniapp = faces["web"] or faces["miniapp"]
    flags = {
        # Java, the DB-backed Java suites (`db-suites`), and `agent-evaluation`
        # (which consumes their Surefire artifacts) all move together.
        "skip_java": not faces["java"],
        # Migrations and vector drills follow the schema, not Java code.
        "skip_db": not faces["schema"],
        # The migration engine (`pom.xml`): a Flyway or driver bump changes how
        # the chain behaves, so the migration gate must not stay closed on a
        # pom-only change.
        "skip_engine": not faces["engine"],
        "skip_web": not (faces["web"] or faces["collaboration"]),
        # The miniapp token file is generated from web/src/styles/tokens.css,
        # so a web token change must re-run the miniapp job.
        "skip_miniapp": not web_or_miniapp,
        "skip_frontend": not faces["frontend"],
        "skip_algorithm": not faces["algorithm"],
        "skip_docker": not faces["docker"],
        "skip_news_worker": not faces["news_worker"],
        "skip_dependency_audit": not faces["dependencies"],
    }
    return {name: "true" if skipped else "false" for name, skipped in flags.items()}


def changed_paths(base: str, head: str) -> list[str]:
    # Two dots, not three: the CI checkout is the pull request's merge commit,
    # so a plain tree diff against the base tip is exactly this change. The
    # three-dot form needs a merge base, which a shallow clone does not have.
    out = subprocess.run(
        ["git", "diff", "--no-renames", "--name-only", base, head],
        check=True,
        capture_output=True,
        text=True,
    )
    return out.stdout.splitlines()


def write_outputs(pairs: dict[str, str], destination: str | None) -> None:
    if not pairs:
        # No flags at all is the fail-safe signal: every job runs.
        return
    lines = [f"{name}={value}" for name, value in pairs.items()]
    if destination:
        with open(destination, "a", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n")
    else:
        print("\n".join(lines))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="base commit of the change")
    parser.add_argument("--head", default="HEAD", help="head commit of the change")
    parser.add_argument(
        "--event",
        default="pull_request",
        help="github.event_name; pull_request and push shrink, anything else runs everything",
    )
    parser.add_argument(
        "--github-output",
        default=None,
        help="write NAME=value lines here (default: stdout)",
    )
    parser.add_argument(
        "--explain",
        action="store_true",
        help="print the per-face verdict as JSON (useful locally)",
    )
    args = parser.parse_args(argv)

    # An unknown event, a missing base (a new branch, a first push) or a failed
    # diff must not suppress a gate. Emit no flags at all: every job then runs.
    if args.event not in ("pull_request", "push") or not args.base:
        pairs: dict[str, str] = {}
        reason = "unsupported event" if args.event not in ("pull_request", "push") else "no base commit"
        if args.explain:
            print(json.dumps({"reason": reason, "suppressed": {}}, ensure_ascii=False))
        write_outputs(pairs, args.github_output)
        return 0

    try:
        paths = changed_paths(args.base, args.head)
    except subprocess.CalledProcessError as error:
        # A failed diff is a failed classification: run everything.
        print(
            f"warning: could not diff {args.base}...{args.head}, running every job: "
            f"{error.stderr.strip()}",
            file=sys.stderr,
        )
        write_outputs({}, args.github_output)
        return 0

    faces = classify(paths)
    flags = suppression(faces)
    if args.explain:
        print(
            json.dumps(
                {
                    "changed_files": len(paths),
                    "faces": {name: on for name, on in faces.items() if on},
                    "flags": flags,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    write_outputs(flags, args.github_output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
