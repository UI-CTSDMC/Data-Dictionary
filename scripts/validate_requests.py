import csv
import json
import os
import re
from pathlib import Path
from collections import Counter

FIELDS = ("variable", "label", "type", "values", "description")
RECORD_FIELDS = ("variable_id", "common_code", "dataset", *FIELDS)

def scope(record):
    return (record["common_code"], record["dataset"])

def identity_keys(record):
    return {("id", normalize(record["variable_id"])), ("name", normalize(record["common_code"]), normalize(record["dataset"]), normalize(record["variable"]))}
DATASET_DIR = Path("datasets")


# Normalize text for case-insensitive comparisons

def normalize(value):
    return value.strip().casefold()


# Load all dictionary datasets dynamically

def load_dictionary():
    dictionary = {}
    ids = set()
    for path in sorted(DATASET_DIR.glob("*.csv")):
        with path.open(encoding="utf-8-sig", newline="") as file:
            reader = csv.DictReader(file)
            if reader.fieldnames != list(RECORD_FIELDS):
                raise ValueError(f"Invalid CSV columns: {path.name}")
            for row in reader:
                validate_record(row)
                if (row["common_code"] or row["dataset"]) != path.stem:
                    raise ValueError(f"Incorrect sheet assignment: {path.name}")
                uid = normalize(row["variable_id"])
                key = normalize(row["variable"])
                records = dictionary.setdefault(scope(row), {})
                if not uid or not key or not row["dataset"].strip() or uid in ids or key in records:
                    raise ValueError(f"Missing or duplicate identity: {path.name}")
                ids.add(uid)
                records[key] = row
    if not dictionary:
        raise ValueError("No dictionary datasets found.")
    return dictionary


# Extract request data from the GitHub issue

def load_requests():
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as file:
        event = json.load(file)

    body = event["issue"].get("body") or ""

    matches = re.findall(
        r"```json[ \t]*\r?\n([\s\S]*?)\r?\n```",
        body
    )

    if len(matches) != 1:
        raise ValueError("Expected exactly one JSON request block.")

    payload = json.loads(matches[0])

    if (
        not isinstance(payload, dict)
        or type(payload.get("schema_version")) is not int
        or payload["schema_version"] != 1
        or not isinstance(payload.get("requests"), list)
        or not payload["requests"]
    ):
        raise ValueError("Invalid request payload.")

    return payload["requests"]


# Validate a complete dictionary record

def validate_record(record):
    if not isinstance(record, dict):
        raise ValueError("Invalid record structure.")

    if set(record) != set(RECORD_FIELDS):
        raise ValueError("Missing or unexpected record fields.")

    if any(not isinstance(record[field], str) for field in RECORD_FIELDS):
        raise ValueError("Record fields must contain text.")


# Validate one change request

def validate_request(request, dictionary, allowed_types):
    warnings = []

    if not isinstance(request, dict):
        raise ValueError("Invalid request structure.")

    required = (
        "id", "action", "variable_id", "dataset", "variable",
        "reason", "created_at", "updated_at"
    )

    for field in required:
        if (
            not isinstance(request.get(field), str)
            or not request[field].strip()
        ):
            raise ValueError(f"Missing or invalid field: {field}")

    action = request["action"]
    if not isinstance(request.get("common_code"), str):
        raise ValueError("Missing or invalid common_code.")
    dataset = scope(request)
    variable = request["variable"]
    key = normalize(variable)

    if action not in ("add", "edit", "delete"):
        raise ValueError("Invalid action.")

    if dataset not in dictionary:
        raise ValueError("Dataset does not exist.")

    records = dictionary[dataset]

    # Validate Add

    if action == "add":
        proposed = request.get("new_record")
        validate_record(proposed)

        if (
            scope(proposed) != dataset
            or proposed["variable_id"] != request["variable_id"]
            or proposed["variable"] != variable
        ):
            raise ValueError("Inconsistent proposed record.")

        if key in records:
            raise ValueError("Variable already exists.")
        if any(normalize(r["variable_id"]) == normalize(request["variable_id"]) for group in dictionary.values() for r in group.values()):
            raise ValueError("Variable ID already exists.")

    # Validate Edit and Delete

    else:
        if key not in records:
            raise ValueError("Variable does not exist.")

        original = request.get("old_record")
        validate_record(original)

        current = records[key]

        if original != current or current["variable_id"] != request["variable_id"]:
            raise ValueError(
                "The original record has changed. "
                "Review the latest dictionary and resubmit."
            )

        if action == "delete":
            return warnings, None

        changes = request.get("changes")

        if not isinstance(changes, dict) or not changes:
            raise ValueError("No proposed changes.")

        proposed = current.copy()

        for field, change in changes.items():
            if field not in FIELDS:
                raise ValueError(f"Invalid editable field: {field}")

            if (
                not isinstance(change, dict)
                or set(change) != {"old", "new"}
                or not isinstance(change["old"], str)
                or not isinstance(change["new"], str)
            ):
                raise ValueError("Invalid change structure.")

            if change["old"] != current[field]:
                raise ValueError(f"Original value mismatch: {field}")

            if change["old"].strip() == change["new"].strip():
                raise ValueError(f"No actual change: {field}")

            proposed[field] = change["new"]

    # Validate proposed variable name

    if not re.fullmatch(
        r"[A-Za-z_][A-Za-z0-9_]{0,31}",
        proposed["variable"]
    ):
        raise ValueError("Invalid SAS variable name.")

    proposed_key = normalize(proposed["variable"])

    if proposed_key in records and (
        action == "add" or proposed_key != key
    ):
        raise ValueError("Proposed variable name already exists.")

    # Validate required metadata

    if not proposed["label"].strip():
        raise ValueError("Label is required.")

    if not proposed["type"].strip():
        raise ValueError("Type is required.")

    if proposed["type"] not in allowed_types:
        raise ValueError("Unrecognized variable type.")

    # Duplicate labels generate warnings only

    for existing_key, record in records.items():
        if action == "edit" and existing_key == key:
            continue

        if normalize(record["label"]) == normalize(proposed["label"]):
            warnings.append(
                "The proposed label is already used "
                "by another variable in this dataset."
            )
            break

    return warnings, proposed


# Validate all requests independently

def main():
    dictionary = load_dictionary()
    requests = load_requests()

    allowed_types = {
        record["type"]
        for records in dictionary.values()
        for record in records.values()
        if record["type"].strip()
    }

    results = []
    request_ids = Counter()
    touched_variables = Counter()
    proposed_labels = Counter()

    for request in requests:
        if isinstance(request, dict):
            request_id = request.get("id")

            if isinstance(request_id, str):
                request_ids[request_id] += 1

    for request in requests:
        result = {
            "request": request,
            "status": "invalid",
            "errors": [],
            "warnings": []
        }

        try:
            warnings, proposed = validate_request(
                request, dictionary, allowed_types
            )

            if request_ids[request["id"]] > 1:
                raise ValueError("Duplicate request ID.")

            dataset = scope(request)

            keys = identity_keys(request)

            if proposed is not None:
                keys.update(identity_keys(proposed))

                label_key = (
                    dataset, normalize(proposed["label"])
                )

                result["label_key"] = label_key
                proposed_labels[label_key] += 1

            result["keys"] = keys
            touched_variables.update(keys)

            result["status"] = "valid"
            result["warnings"] = warnings

        except ValueError as error:
            result["errors"].append(str(error))

        results.append(result)

    # Detect conflicts between requests in the same issue

    for result in results:
        keys = result.pop("keys", set())
        label_key = result.pop("label_key", None)

        if any(touched_variables[key] > 1 for key in keys):
            result["status"] = "invalid"
            result["errors"].append(
                "Conflicting requests for the same variable."
            )

        if label_key and proposed_labels[label_key] > 1:
            result["warnings"].append(
                "Multiple requests propose the same label."
            )

    valid_count = sum(
        result["status"] == "valid" for result in results
    )

    report = {
        "total": len(results),
        "valid": valid_count,
        "invalid": len(results) - valid_count,
        "results": results
    }

    with open("validation_results.json", "w", encoding="utf-8") as file:
        json.dump(report, file, indent=2, ensure_ascii=False)

    print(f"Total requests: {report['total']}")
    print(f"Valid requests: {report['valid']}")
    print(f"Invalid requests: {report['invalid']}")


if __name__ == "__main__":
    main()
