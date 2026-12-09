
import html
import json
import os
import re
import subprocess
from pathlib import Path

from validate_requests import (
    load_dictionary,
    validate_request
)


REPO = os.environ["REPO"]
PR_NUMBER = os.environ["PR_NUMBER"]
REVIEWER = os.environ["REVIEWER"]
REVIEW_URL = os.environ["REVIEW_URL"]
REVIEW_ID = os.environ["REVIEW_ID"]
REVIEW_SHA = os.environ["REVIEW_SHA"]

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


def api(endpoint):
    return json.loads(
        run("gh", "api", endpoint)
    )


def safe(value):
    return (
        html.escape(str(value))
        .replace("@", "&#64;")
        .replace("`", "&#96;")
    )


def set_output(name, value):
    with open(
        os.environ["GITHUB_OUTPUT"],
        "a",
        encoding="utf-8"
    ) as file:
        file.write(f"{name}={value}\n")


def comment_issue(issue_number, message):
    run(
        "gh", "issue", "comment",
        str(issue_number),
        "--repo", REPO,
        "--body", message
    )


def comment_pr(message):
    run(
        "gh", "pr", "comment",
        PR_NUMBER,
        "--repo", REPO,
        "--body", message
    )


# ==================================================
# Check reviewer authorization
# ==================================================

def authorized_reviewer():
    permission = api(
        f"repos/{REPO}/collaborators/"
        f"{REVIEWER}/permission"
    )["permission"]

    return permission in (
        "admin", "maintain", "write"
    )


# ==================================================
# Retrieve and verify pull request
# ==================================================

def get_pull_request():
    return api(
        f"repos/{REPO}/pulls/{PR_NUMBER}"
    )


def eligible_pull_request(pr):
    head_repo = pr["head"].get("repo") or {}

    return (
        pr["state"] == "open"
        and pr["user"]["login"] == "github-actions[bot]"
        and pr["base"]["ref"] == "main"
        and pr["head"]["ref"].startswith(PREFIX)
        and head_repo.get("full_name", "").casefold()
        == REPO.casefold()
    )


# ==================================================
# Verify that approval is still current
# ==================================================

def current_approval(pr):
    if pr["head"]["sha"] != REVIEW_SHA:
        return False

    pages = json.loads(
        run(
            "gh", "api",
            "--paginate", "--slurp",
            f"repos/{REPO}/pulls/{PR_NUMBER}/reviews"
        )
    )

    reviews = [
        review
        for page in pages
        for review in page
    ]

    reviewer_reviews = [
        review
        for review in reviews
        if (
            review["user"]["login"].casefold()
            == REVIEWER.casefold()
            and review["state"] in (
                "APPROVED",
                "CHANGES_REQUESTED",
                "DISMISSED"
            )
        )
    ]

    if not reviewer_reviews:
        return False

    latest = max(
        reviewer_reviews,
        key=lambda review: review["id"]
    )

    return (
        str(latest["id"]) == REVIEW_ID
        and latest["state"] == "APPROVED"
        and latest["commit_id"] == pr["head"]["sha"]
    )


# ==================================================
# Retrieve original request metadata
# ==================================================

def get_metadata(pr):
    body = pr.get("body") or ""

    matches = re.findall(
        r"<!-- DICTIONARY_REQUEST_METADATA:\s*"
        r"([\s\S]*?)\s*-->",
        body
    )

    if len(matches) != 1:
        raise ValueError(
            "Invalid pull request metadata."
        )

    metadata = json.loads(matches[0])

    if metadata.get("schema_version") != 1:
        raise ValueError(
            "Invalid metadata version."
        )

    required = (
        "request_id",
        "fingerprint",
        "requester",
        "issue_number",
        "affected_keys"
    )

    if any(field not in metadata for field in required):
        raise ValueError(
            "Incomplete request metadata."
        )

    return metadata


# ==================================================
# Retrieve original request from source issue
# ==================================================

def get_original_request(metadata):
    issue_number = int(metadata["issue_number"])

    issue = api(
        f"repos/{REPO}/issues/{issue_number}"
    )

    if (
        issue["user"]["login"].casefold()
        != metadata["requester"].casefold()
    ):
        raise ValueError(
            "Original requester mismatch."
        )

    body = issue.get("body") or ""

    matches = re.findall(
        r"```json[ \t]*\r?\n([\s\S]*?)\r?\n```",
        body
    )

    if len(matches) != 1:
        raise ValueError(
            "Invalid original request data."
        )

    payload = json.loads(matches[0])

    if (
        not isinstance(payload, dict)
        or payload.get("schema_version") != 1
        or not isinstance(payload.get("requests"), list)
    ):
        raise ValueError(
            "Invalid original request payload."
        )

    requests = [
        request
        for request in payload["requests"]
        if isinstance(request, dict)
        and request.get("id") == metadata["request_id"]
    ]

    if len(requests) != 1:
        raise ValueError(
            "Original request could not be identified."
        )

    return requests[0]


# ==================================================
# Close invalid requests
# ==================================================

def close_invalid_request(issue_number, reason):

    print(f"Final validation failed: {reason}")

    message = (
        "❌ **Final validation failed.**\n\n"
        f"Reason: {safe(reason)}\n\n"
        "No dictionary changes were applied. "
        "Please review the latest dictionary "
        "and submit a new request."
    )

    run(
        "gh", "pr", "close",
        PR_NUMBER,
        "--repo", REPO,
        "--comment", message
    )

    comment_issue(
        issue_number,
        f"Pull request #{PR_NUMBER}\n\n{message}"
    )


# ==================================================
# Final validation and automatic merge
# ==================================================

def main():

    print("Starting approval processing with CSV conflict resolution.")
    print(f"Processing pull request #{PR_NUMBER}")

    set_output("merged", "false")

    if not authorized_reviewer():
        print("Reviewer is not authorized.")
        return

    pr = get_pull_request()

    if not eligible_pull_request(pr):
        print("Pull request is not eligible.")
        return

    if not current_approval(pr):
        print("Approval is no longer current.")
        return

    print("Reviewer authorization and approval verified.")

    metadata = get_metadata(pr)

    issue_number = int(metadata["issue_number"])

    set_output("issue_number", issue_number)

    # Configure existing request functions

    os.environ["ISSUE_NUMBER"] = str(issue_number)
    os.environ["REQUESTER"] = metadata["requester"]

    from create_pull_requests import (
        verify_identity,
        verify_recovery_branch,
        read_branch_metadata,
        affected_keys,
        branch_name,
        get_allowed_types,
        apply_request
    )

    # Retrieve the latest main branch

    run(
        "git", "fetch", "origin",
        "refs/heads/main:refs/remotes/origin/main"
    )

    run(
        "git", "checkout",
        "--detach", "origin/main"
    )

    main_sha = run(
        "git", "rev-parse", "HEAD"
    )

    head_sha = pr["head"]["sha"]
    branch = pr["head"]["ref"]

    print(f"Latest main commit: {main_sha}")
    print(f"Approved request commit: {head_sha}")

    # Verify original request and approved branch

    try:
        request = get_original_request(metadata)

        verify_identity(request, metadata)

        if branch != branch_name(request):
            raise ValueError(
                "Request branch mismatch."
            )

        expected_keys = [
            list(key)
            for key in affected_keys(request)
        ]

        if metadata["affected_keys"] != expected_keys:
            raise ValueError(
                "Affected variables mismatch."
            )

        branch_metadata = read_branch_metadata(
            branch, head_sha
        )

        if branch_metadata != metadata:
            raise ValueError(
                "Branch and PR metadata do not match."
            )

        verify_recovery_branch(
            request,
            branch,
            head_sha,
            branch_metadata
        )

        print("Original request and approved branch verified.")

        run(
            "git", "checkout",
            "--detach", main_sha
        )

        dictionary = load_dictionary()

        allowed_types = get_allowed_types(
            dictionary
        )

        warnings, proposed = validate_request(
            request,
            dictionary,
            allowed_types
        )

        # Generate the expected updated CSV

        path = apply_request(
            request, proposed
        )

        expected_content = path.read_bytes()

        print("Final validation passed.")
        print(f"Expected CSV file: {path.as_posix()}")

    except ValueError as error:
        run("git", "reset", "--hard", "HEAD")

        close_invalid_request(
            issue_number, str(error)
        )
        return

    finally:
        run("git", "reset", "--hard", "HEAD")

    # ==================================================
    # Check merge and resolve validated CSV conflicts
    # ==================================================

    conflict_resolved = False

    try:

        print("Checking Git merge.")

        merge_test = subprocess.run(
            [
                "git", "merge",
                "--no-commit",
                "--no-ff",
                head_sha
            ],
            capture_output=True,
            text=True
        )

        if merge_test.returncode != 0:

            print("Git merge did not complete automatically.")
            print(merge_test.stdout)
            print(merge_test.stderr)

            conflicted_files = run(
                "git", "diff",
                "--name-only",
                "--diff-filter=U"
            ).splitlines()

            print(f"Conflicted files: {conflicted_files}")

            if conflicted_files != [path.as_posix()]:

                message = (
                    "⚠️ **Automatic merge could not be completed.**\n\n"
                    "An unexpected Git merge error or conflict "
                    "was detected. "
                    "The pull request remains open. "
                    "No dictionary changes were applied."
                )

                print(message)

                comment_pr(message)

                comment_issue(
                    issue_number,
                    f"Pull request #{PR_NUMBER}\n\n{message}"
                )

                return

            # Resolve only the expected CSV conflict using
            # validated content generated from latest main.

            print("Resolving expected CSV conflict.")

            path.write_bytes(expected_content)

            run(
                "git", "add",
                "--", path.as_posix()
            )

            conflict_resolved = True

            print("CSV conflict resolved locally.")

        else:

            print("No Git merge conflict detected.")

        # Verify that the merge contains only expected changes.

        changed_files = run(
            "git", "diff",
            "--cached", "--name-only"
        ).splitlines()

        unresolved_files = run(
            "git", "diff",
            "--name-only",
            "--diff-filter=U"
        ).splitlines()

        correct_merge = (
            changed_files == [path.as_posix()]
            and not unresolved_files
            and path.read_bytes() == expected_content
        )

        if not correct_merge:

            close_invalid_request(
                issue_number,
                "The proposed merge contains unexpected changes."
            )

            return

        print("Merge content verified successfully.")

        # Confirm main and approval have not changed.

        latest_main = run(
            "git", "ls-remote",
            "origin", "refs/heads/main"
        ).split()[0]

        latest_pr = get_pull_request()

        if (
            latest_main != main_sha
            or not eligible_pull_request(latest_pr)
            or not current_approval(latest_pr)
            or not authorized_reviewer()
        ):

            message = (
                "⚠️ Automatic merge was stopped because "
                "the repository or approval status changed "
                "during processing. "
                "Please review the request again."
            )

            print(message)

            comment_pr(message)
            comment_issue(issue_number, message)

            return

        if conflict_resolved:

            # Create a merge commit preserving both the latest
            # main commit and the original approved PR commit.

            print("Creating validated conflict-resolution merge commit.")

            tree_sha = run(
                "git", "write-tree"
            )

            merge_sha = run(
                "git", "commit-tree",
                tree_sha,
                "-p", main_sha,
                "-p", head_sha,
                "-m",
                f"Merge dictionary request #{PR_NUMBER}",
                "-m",
                f"Approved by: {REVIEWER}\n"
                f"Review ID: {REVIEW_ID}\n"
                f"Approved commit: {head_sha}\n"
                f"Review URL: {REVIEW_URL}\n"
                "CSV conflict resolved using final validated content."
            )

            run(
                "git", "merge", "--abort"
            )

            # Push the validated merge commit without force.
            # A divergent update to main will cause rejection.

            print(f"Pushing validated merge commit: {merge_sha}")

            run(
                "git", "push",
                "origin",
                f"{merge_sha}:refs/heads/main"
            )

            print("Conflict-resolution merge commit pushed successfully.")

        else:

            # Preserve the existing GitHub merge process
            # for requests without conflicts.

            run(
                "git", "merge", "--abort"
            )

            print("Performing standard GitHub merge.")

            result = json.loads(
                run(
                    "gh", "api",
                    "--method", "PUT",
                    f"repos/{REPO}/pulls/{PR_NUMBER}/merge",
                    "-f", f"sha={head_sha}",
                    "-f", "merge_method=merge"
                )
            )

            if not result.get("merged"):
                raise RuntimeError(
                    result.get(
                        "message",
                        "Automatic merge failed."
                    )
                )

            print("Standard GitHub merge completed successfully.")

    finally:

        # Clean up any unfinished local merge.

        merge_head = subprocess.run(
            ["git", "rev-parse", "--verify", "MERGE_HEAD"],
            capture_output=True,
            text=True
        )

        if merge_head.returncode == 0:
            run(
                "git", "merge", "--abort"
            )

    # ==================================================
    # Report successful merge
    # ==================================================

    set_output("merged", "true")

    message = (
        "✅ **Request approved and merged.**\n\n"
        f"Pull request: #{PR_NUMBER}\n\n"
        f"Approved by: @{REVIEWER}\n\n"
        f"[Review details]({REVIEW_URL})\n\n"
        "Final validation passed. "
        "Dictionary CSV changes were merged into main. "
        "Excel and JSON generation will follow."
    )

    if conflict_resolved:
        message += (
            "\n\n**Automatic conflict resolution:**\n\n"
            "A CSV merge conflict was resolved using the "
            "validated request applied to the latest dictionary. "
            "Previously merged dictionary changes were preserved."
        )

    if warnings:
        message += "\n\n**Validation warnings:**"

        for warning in warnings:
            message += f"\n- {safe(warning)}"

    comment_issue(issue_number, message)

    print("Request successfully merged.")


if __name__ == "__main__":
    main()
