import csv
import hashlib
import html
import io
import json
import os
import re
import subprocess
from pathlib import Path

from validate_requests import (
    FIELDS, RECORD_FIELDS, identity_keys,
    normalize,
    load_dictionary,
    validate_request
)

REPO = os.environ["REPO"]
ISSUE_NUMBER = os.environ["ISSUE_NUMBER"]
REQUESTER = os.environ["REQUESTER"]

PREFIX = "dictionary-request/"


# ==================================================
# Git and GitHub commands
# ==================================================

def run(*args):
    result = subprocess.run(
        args,
        check=True,
        capture_output=True,
        text=True
    )
    return result.stdout.strip()


def canonical_json(value):
    return json.dumps(
        value,
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":")
    )


def digest(value):
    return hashlib.sha256(
        value.encode("utf-8")
    ).hexdigest()


def branch_name(request):
    return PREFIX + digest(request["id"])


def request_fingerprint(request):
    return digest(canonical_json({
        "request": request,
        "requester": REQUESTER.casefold()
    }))


# ==================================================
# Identify affected variables
# ==================================================

def affected_keys(request):
    keys = identity_keys(request)
    if request["action"] == "edit":
        rename = request["changes"].get("variable")
        if rename:
            keys.update(identity_keys({**request, "variable": rename["new"]}))
    return sorted(keys)


# ==================================================
# Preserve original CSV formatting
# ==================================================

def csv_records(text):
    reader = csv.reader(
        io.StringIO(text, newline=""),
        strict=True
    )

    physical_lines = list(
        io.StringIO(text, newline="")
    )

    records = []
    start = 0

    for values in reader:
        end = reader.line_num

        raw = "".join(
            physical_lines[start:end]
        )

        records.append((values, raw))
        start = end

    return records


def record_ending(raw):
    if raw.endswith("\r\n"):
        return "\r\n"

    if raw.endswith("\n"):
        return "\n"

    if raw.endswith("\r"):
        return "\r"

    return ""


def encode_record(values, ending):
    buffer = io.StringIO(newline="")

    writer = csv.writer(
        buffer,
        lineterminator="\r\n"
    )

    writer.writerow(values)

    return buffer.getvalue()[:-2] + ending


def apply_request(request, proposed):
    paths = {
        path.stem: path
        for path in Path("datasets").glob("*.csv")
    }

    path = paths[request["common_code"] or request["dataset"]]
    original = path.read_bytes()

    bom = (
        b"\xef\xbb\xbf"
        if original.startswith(b"\xef\xbb\xbf")
        else b""
    )

    text = original.decode("utf-8-sig")
    records = csv_records(text)

    if not records or records[0][0] != list(RECORD_FIELDS):
        raise ValueError("Invalid CSV header.")

    ending = next(
        (
            record_ending(raw)
            for _, raw in records
            if record_ending(raw)
        ),
        "\n"
    )

    output = [records[0][1]]
    matched = 0

    action = request["action"]
    target = normalize(request["variable_id"])

    for values, raw in records[1:]:

        if not values:
            output.append(raw)
            continue

        if len(values) != len(RECORD_FIELDS):
            raise ValueError("Invalid CSV record.")

        if normalize(values[0]) != target:
            output.append(raw)
            continue

        matched += 1

        if action == "add":
            raise ValueError("Variable already exists.")

        if action == "edit":
            output.append(
                encode_record(
                    [proposed[field] for field in RECORD_FIELDS],
                    record_ending(raw)
                )
            )

        # Delete: omit only the matching record.

    if action in ("edit", "delete") and matched != 1:
        raise ValueError(
            "Expected exactly one matching variable."
        )

    if action == "add":

        if output and not record_ending(output[-1]):
            output.append(ending)

        output.append(
            encode_record(
                [proposed[field] for field in RECORD_FIELDS],
                ending
            )
        )

    updated = bom + "".join(output).encode("utf-8")

    if updated == original:
        raise ValueError("No CSV changes detected.")

    path.write_bytes(updated)

    return path


# ==================================================
# Retrieve existing pull requests
# ==================================================

def get_pull_requests(branch=None):
    args = [
        "gh", "api",
        "--paginate",
        "--slurp",
        f"repos/{REPO}/pulls",
        "-X", "GET",
        "-f", "state=all",
        "-F", "per_page=100"
    ]

    if branch:
        owner = REPO.split("/")[0]

        args.extend([
            "-f", f"head={owner}:{branch}"
        ])

    pages = json.loads(run(*args))

    return [
        pr
        for page in pages
        for pr in page
    ]


# ==================================================
# Retrieve remote request branches
# ==================================================

def get_remote_branches():
    output = run(
        "git", "ls-remote",
        "--heads", "origin",
        f"refs/heads/{PREFIX}*"
    )

    branches = {}

    for line in output.splitlines():
        sha, ref = line.split("\t", 1)

        name = ref.removeprefix("refs/heads/")

        branches[name] = sha

    return branches


# ==================================================
# Request metadata
# ==================================================

def build_metadata(request):
    return {
        "schema_version": 1,
        "request_id": request["id"],
        "fingerprint": request_fingerprint(request),
        "requester": REQUESTER,
        "issue_number": ISSUE_NUMBER,
        "affected_keys": affected_keys(request)
    }


def read_branch_metadata(branch, sha):
    run(
        "git", "fetch", "origin",
        f"refs/heads/{branch}"
    )

    fetched = run(
        "git", "rev-parse", "FETCH_HEAD"
    )

    if fetched != sha:
        raise ValueError(
            "Remote branch changed during processing."
        )

    message = run(
        "git", "show",
        "-s", "--format=%B", sha
    )

    marker = "DICTIONARY_REQUEST_METADATA:"

    lines = [
        line[len(marker):].strip()
        for line in message.splitlines()
        if line.startswith(marker)
    ]

    if len(lines) != 1:
        raise ValueError(
            f"Invalid metadata on branch {branch}."
        )

    metadata = json.loads(lines[0])

    if metadata.get("schema_version") != 1:
        raise ValueError("Invalid metadata version.")

    if not isinstance(
        metadata.get("affected_keys"), list
    ):
        raise ValueError("Invalid affected variables.")

    return metadata


def read_pr_metadata(pr):
    body = pr.get("body") or ""

    matches = re.findall(
        r"<!-- DICTIONARY_REQUEST_METADATA:\s*"
        r"([\s\S]*?)\s*-->",
        body
    )

    if len(matches) != 1:
        raise ValueError(
            "Existing PR has invalid request metadata."
        )

    return json.loads(matches[0])


# ==================================================
# Check request identity
# ==================================================

def verify_identity(request, metadata):

    if metadata.get("request_id") != request["id"]:
        raise ValueError("Request ID mismatch.")

    if metadata.get("fingerprint") != request_fingerprint(request):
        raise ValueError(
            "The same request ID was previously used "
            "with different content or by another requester."
        )


def check_existing_request(request):
    branch = branch_name(request)

    existing = get_pull_requests(branch)

    if existing:

        if len(existing) != 1:
            raise ValueError(
                "Multiple PRs found for the same request ID."
            )

        pr = existing[0]

        verify_identity(
            request,
            read_pr_metadata(pr)
        )

        return {
            "status": "existing",
            "url": pr["html_url"],
            "state": (
                "merged" if pr.get("merged_at")
                else pr["state"]
            )
        }

    branches = get_remote_branches()

    if branch in branches:
        metadata = read_branch_metadata(
            branch, branches[branch]
        )

        verify_identity(request, metadata)

    return None


# ==================================================
# Check conflicting active requests
# ==================================================

def check_conflicts(request, branches, pull_requests):
    target_keys = set(affected_keys(request))
    own_branch = branch_name(request)

    pr_states = {}

    for pr in pull_requests:
        head = pr.get("head", {})
        repository = head.get("repo") or {}

        if repository.get("full_name", "").casefold() != REPO.casefold():
            continue

        name = head.get("ref", "")

        if not name.startswith(PREFIX):
            continue

        pr_states.setdefault(name, []).append(
            pr["state"]
        )

        if pr["state"] != "open":
            continue

        if name == own_branch:
            continue

        metadata = read_pr_metadata(pr)

        existing_keys = {
            tuple(key)
            for key in metadata["affected_keys"]
        }

        if target_keys.intersection(existing_keys):
            raise ValueError(
                f"Another active request already exists "
                f"for this variable (PR #{pr['number']}). "
                "Resubmit after it has been resolved."
            )

    # Check branches without an associated pull request.

    for branch, sha in branches.items():

        if branch == own_branch:
            continue

        if branch in pr_states:
            continue

        metadata = read_branch_metadata(
            branch, sha
        )

        existing_keys = {
            tuple(key)
            for key in metadata["affected_keys"]
        }

        if target_keys.intersection(existing_keys):
            raise ValueError(
                "Another pending request already exists "
                "for this variable. Its branch has been "
                "created, but its pull request is pending."
            )


# ==================================================
# Format pull request description
# ==================================================

def safe(value):
    return (
        html.escape(str(value))
        .replace("@", "&#64;")
        .replace("`", "&#96;")
    )


def create_pr_body(request, warnings, metadata):
    action = request["action"]

    lines = [
        "## Request Information",
        "",
        f"- **Requested by:** {safe(metadata['requester'])}",
        f"- **Source Issue:** #{metadata['issue_number']}",
        f"- **Action:** {action.upper()}",
        f"- **Common Code:** {safe(request['common_code'] or 'Independent')}",
        f"- **Variable ID:** {safe(request['variable_id'])}",
        f"- **Dataset:** {safe(request['dataset'])}",
        f"- **Variable:** {safe(request['variable'])}",
        f"- **Request ID:** {safe(request['id'])}",
        "",
        "### Reason",
        "",
        f"<pre>{safe(request['reason'])}</pre>",
        "",
        "## Proposed Changes",
        ""
    ]

    if action == "edit":

        for field, change in request["changes"].items():
            lines.extend([
                f"### {field.capitalize()}",
                "",
                "**Current value:**",
                f"<pre>{safe(change['old'] or '(empty)')}</pre>",
                "",
                "**Proposed value:**",
                f"<pre>{safe(change['new'] or '(empty)')}</pre>",
                ""
            ])

    else:

        record = request[
            "new_record" if action == "add"
            else "old_record"
        ]

        for field in FIELDS:
            lines.extend([
                f"**{field.capitalize()}:**",
                f"<pre>{safe(record[field] or '(empty)')}</pre>",
                ""
            ])

    lines.extend([
        "## Validation",
        "",
        "Request validation passed.",
        ""
    ])

    for warning in warnings:
        lines.append(
            f"- Warning: {safe(warning)}"
        )

    lines.extend([
        "",
        "## Review Status",
        "",
        "Awaiting human review and approval.",
        "",
        "<!-- DICTIONARY_REQUEST_METADATA:",
        canonical_json(metadata),
        "-->"
    ])

    return "\n".join(lines)


# ==================================================
# Revalidate against the latest main branch
# ==================================================

def get_allowed_types(dictionary):
    return {
        record["type"]
        for records in dictionary.values()
        for record in records.values()
        if record["type"].strip()
    }


def validate_latest(request):
    run(
        "git", "fetch", "origin",
        "refs/heads/main:refs/remotes/origin/main"
    )

    run(
        "git", "checkout",
        "--detach", "origin/main"
    )

    dictionary = load_dictionary()

    allowed_types = get_allowed_types(dictionary)

    return validate_request(
        request,
        dictionary,
        allowed_types
    )


# ==================================================
# Verify a previously created branch
# ==================================================

def verify_recovery_branch(
    request, branch, sha, metadata
):
    verify_identity(request, metadata)

    parents = run(
        "git", "rev-list",
        "--parents", "-n", "1", sha
    ).split()

    if len(parents) != 2:
        raise ValueError(
            "Recovery branch must contain "
            "one non-merge request commit."
        )

    parent = parents[1]

    run(
        "git", "merge-base",
        "--is-ancestor", parent, "origin/main"
    )

    run(
        "git", "checkout",
        "--detach", parent
    )

    dictionary = load_dictionary()

    allowed_types = get_allowed_types(dictionary)

    _, proposed = validate_request(
        request,
        dictionary,
        allowed_types
    )

    path = apply_request(request, proposed)

    expected = path.read_bytes()

    actual = subprocess.run(
        ["git", "show", f"{sha}:{path.as_posix()}"],
        check=True,
        capture_output=True
    ).stdout

    if expected != actual:
        raise ValueError(
            "Recovery branch content does not "
            "match the original request."
        )

    changed = run(
        "git", "diff",
        "--name-only", parent, sha
    ).splitlines()

    if changed != [path.as_posix()]:
        raise ValueError(
            "Recovery branch contains unexpected changes."
        )

    run("git", "reset", "--hard", "HEAD")

    run(
        "git", "checkout",
        "--detach", sha
    )


# ==================================================
# Create or recover one pull request
# ==================================================

def create_pull_request(request, initial_warnings):
    branch = branch_name(request)
    metadata = build_metadata(request)

    existing = check_existing_request(request)

    if existing is not None:
        return existing

    branches = get_remote_branches()
    pull_requests = get_pull_requests()

    check_conflicts(
        request,
        branches,
        pull_requests
    )

    warnings, proposed = validate_latest(request)

    warnings = list(dict.fromkeys(
        initial_warnings + warnings
    ))

    title = " ".join(
        (
            f"{request['action'].upper()} — "
            f"{request['dataset']} / "
            f"{request['variable']}"
        ).split()
    )

    recovered = branch in branches

    if recovered:
        sha = branches[branch]

        existing_metadata = read_branch_metadata(
            branch, sha
        )

        verify_recovery_branch(
            request,
            branch,
            sha,
            existing_metadata
        )

        metadata = existing_metadata

    else:
        path = apply_request(request, proposed)

        run("git", "add", "--", str(path))

        message = (
            title
            + "\n\nDICTIONARY_REQUEST_METADATA:"
            + canonical_json(metadata)
        )

        run("git", "commit", "-m", message)

        run(
            "git", "push",
            f"--force-with-lease=refs/heads/{branch}:",
            "origin",
            f"HEAD:refs/heads/{branch}"
        )

    body = create_pr_body(
        request,
        warnings,
        metadata
    )

    body_path = Path("pull_request_body.md")
    body_path.write_text(body, encoding="utf-8")

    url = run(
        "gh", "pr", "create",
        "--repo", REPO,
        "--base", "main",
        "--head", branch,
        "--title", title,
        "--body-file", str(body_path)
    )

    return {
        "status": "recovered" if recovered else "created",
        "url": url
    }


# ==================================================
# Process all requests independently
# ==================================================

def main():

    with open(
        "validation_results.json",
        encoding="utf-8"
    ) as file:
        validation = json.load(file)

    run(
        "git", "config", "user.name",
        "github-actions[bot]"
    )

    run(
        "git", "config", "user.email",
        "41898282+github-actions[bot]@users.noreply.github.com"
    )

    results = []

    for item in validation["results"]:
        request = item["request"]

        if not isinstance(request, dict):
            request = {}

        result = {
            "id": request.get("id", ""),
            "action": request.get("action", ""),
            "dataset": request.get("dataset", ""),
            "common_code": request.get("common_code", ""),
            "variable": request.get("variable", "")
        }

        try:
            request_id = request.get("id")
            existing = None

            # Check request identity before validation status.

            if isinstance(request_id, str) and request_id.strip():
                existing = check_existing_request(request)

            if existing is not None:
                result.update(existing)

            elif item["status"] != "valid":
                result["status"] = "invalid"
                result["errors"] = item.get("errors", [])

            else:
                result.update(
                    create_pull_request(
                        request,
                        item.get("warnings", [])
                    )
                )

        except (
            ValueError,
            OSError,
            subprocess.CalledProcessError
        ) as error:

            result["status"] = "failed"

            if isinstance(error, subprocess.CalledProcessError):
                result["error"] = (
                    error.stderr
                    or "Git or GitHub command failed."
                ).strip()

            else:
                result["error"] = str(error)

        finally:
            run("git", "reset", "--hard", "HEAD")

        results.append(result)

    report = {
        "total": len(results),
        "total_valid": validation["valid"],
        "created": sum(
            r["status"] == "created"
            for r in results
        ),
        "recovered": sum(
            r["status"] == "recovered"
            for r in results
        ),
        "existing": sum(
            r["status"] == "existing"
            for r in results
        ),
        "invalid": sum(
            r["status"] == "invalid"
            for r in results
        ),
        "failed": sum(
            r["status"] == "failed"
            for r in results
        ),
        "results": results
    }

    with open(
        "pull_request_results.json",
        "w",
        encoding="utf-8"
    ) as file:
        json.dump(
            report,
            file,
            indent=2,
            ensure_ascii=False
        )

    print(f"Total requests: {report['total']}")
    print(f"PRs created: {report['created']}")
    print(f"PRs recovered: {report['recovered']}")
    print(f"Existing PRs: {report['existing']}")
    print(f"Invalid requests: {report['invalid']}")
    print(f"Failed requests: {report['failed']}")


if __name__ == "__main__":
    main()
