





document.addEventListener("DOMContentLoaded", async () => {

    // Dictionary state

    let allRecords = [];
    let filteredRecords = [];
    let currentPage = 1;
    let rowsPerPage = 10;

    const columnFilters = new Map();

    let sortColumn = null;
    let sortDirection = 1;
    let activeMenu = null;
    let activeButton = null;

    const headerButtons = new Map();

    const collator = new Intl.Collator("en", {
        numeric: true,
        sensitivity: "base"
    });


    // Page elements

    const searchInput = document.getElementById("search-input");
    const searchButton = document.getElementById("search-button");
    const commonFilter = document.getElementById("common-filter");
    const datasetFilter = document.getElementById("dataset-filter");
    const typeFilter = document.getElementById("type-filter");
    const clearFilters = document.getElementById("clear-filters");
    const rowsPerPageSelect = document.getElementById("rows-per-page");

    const tableBody = document.getElementById("dictionary-body");
    const resultCount = document.getElementById("result-count");
    const loadingStatus = document.getElementById("loading-status");

    const pageInfo = document.getElementById("page-info");
    const pageNumbers = document.getElementById("page-numbers");
    const previousPage = document.getElementById("previous-page");
    const nextPage = document.getElementById("next-page");

    const lastUpdated = document.getElementById("last-updated");
    const downloadExcel = document.getElementById("download-excel");


    // Edit form elements

    const editDialog = document.getElementById("edit-dialog");
    const editForm = document.getElementById("edit-form");

    const editDataset = document.getElementById("edit-dataset");
    const editVariable = document.getElementById("edit-variable");
    const editReason = document.getElementById("edit-reason");

    const editCancel = document.getElementById("edit-cancel");
    const editSubmit = document.getElementById("edit-submit");

    const editFields = {
        label: document.getElementById("edit-label"),
        type: document.getElementById("edit-type"),
        values: document.getElementById("edit-values"),
        description: document.getElementById("edit-description")
    };

    const addVariable = document.getElementById("add-variable");
    const addDataset = document.getElementById("add-dataset");
    const addCommonCode = document.getElementById("add-common-code");
    const editCommonCode = document.getElementById("edit-common-code");

    const editTitle = document.getElementById("edit-title");
    const editSubtitle = document.getElementById("edit-subtitle");
    const editError = document.getElementById("edit-error");
    const labelWarning = document.createElement("p");

    labelWarning.className = "edit-error";
    labelWarning.style.color = "#946200";
    labelWarning.style.margin = "0";
    labelWarning.setAttribute("role", "status");

    labelWarning.textContent =
        "This label is already used by another variable " +
        "in this dataset or Pending Changes.";

    labelWarning.hidden = true;

    editFields.label.after(labelWarning);

    const variableDetails = document.getElementById("variable-details");
    const deleteNotice = document.getElementById("delete-notice");

    let originalRecord = null;
    let newVariableId = null;
    let changeMode = null;


    // Dictionary columns

    const columns = [
        "common_code",
        "dataset",
        "variable",
        "label",
        "type",
        "values",
        "description"
    ];


    // Excel download

    downloadExcel.href = "master_data_dictionary.xlsx";


    // Load dictionary

    try {

        loadingStatus.textContent = "Loading dictionary...";

        const response = await fetch("dictionary.json", {
            cache: "no-cache"
        });

        if (!response.ok) {
            throw new Error("Unable to load dictionary.");
        }

        const dictionary = await response.json();

        if (!Array.isArray(dictionary.variables)) {
            throw new Error("Invalid dictionary format.");
        }

        const fields = ["variable_id", "common_code", "dataset", "variable", "label", "type", "values", "description"];
        if (dictionary.variables.some(record => !record || fields.some(field => typeof record[field] !== "string") || !record.variable_id || !record.dataset || !record.variable) || new Set(dictionary.variables.map(record => record.variable_id.toLowerCase())).size !== dictionary.variables.length) {
            throw new Error("Dictionary schema is outdated or invalid. Regenerate dictionary.json.");
        }
        allRecords = dictionary.variables;
        filteredRecords = [...allRecords];

        rowsPerPage = Number(rowsPerPageSelect.value);

        if (dictionary.last_updated) {

            const updatedDate = new Date(dictionary.last_updated);

            if (!Number.isNaN(updatedDate.getTime())) {

                lastUpdated.textContent = updatedDate.toLocaleDateString(
                    "en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric"
                    }
                );

            }

        }

        populateFilters();
        initializeColumnFilters();
        renderTable();

        addVariable.disabled = false;

        loadingStatus.textContent = "";

    } catch (error) {

        loadingStatus.textContent = "Unable to load dictionary.";

        showEmptyState("Dictionary data could not be loaded.");

        previousPage.disabled = true;
        nextPage.disabled = true;

        console.error(error);

        return;

    }


    // Populate filter options

    function scopeKey(record) {
        return JSON.stringify([record.common_code ?? "", record.dataset ?? ""]);
    }

    function scopeLabel(record) {
        return `${record.common_code || "Independent"} / ${record.dataset}`;
    }

    function selectedScope() {
        return [addCommonCode.value === "independent" ? "" : addCommonCode.value.slice(5), addDataset.value];
    }

    function populateAddDatasets(preferred = "") {
        const code = selectedScope()[0];
        const datasets = [...new Set(allRecords.filter(item => item.common_code === code)
            .map(item => item.dataset).filter(Boolean))].sort(collator.compare);
        addDataset.replaceChildren(new Option("Select dataset", ""));
        datasets.forEach(dataset => addDataset.add(new Option(dataset, dataset)));
        addDataset.value = datasets.includes(preferred) ? preferred : "";
    }

    function populateFilters() {
        commonFilter.add(new Option("Independent datasets", "independent"));
        [...new Set(allRecords.map(record => record.common_code).filter(Boolean))].sort(collator.compare).forEach(code => commonFilter.add(new Option(code, "code:" + code)));

        populateDatasetFilter();

        const types = [...new Set(
            allRecords.map(record => record.type).filter(Boolean)
        )].sort((a, b) => a.localeCompare(b));

        types.forEach(type => {

            typeFilter.add(
                new Option(type, type)
            );

        });

    }


    // Dataset options follow the selected Common Code.
    function matchesCommonScope(record) {
        const common = commonFilter.value;
        return !common || (common === "independent"
            ? !record.common_code
            : common === "code:" + record.common_code);
    }

    function populateDatasetFilter() {
        const previous = datasetFilter.value;
        const datasets = [...new Set(allRecords
            .filter(matchesCommonScope)
            .map(record => record.dataset).filter(Boolean))]
            .sort(collator.compare);

        datasetFilter.replaceChildren(new Option("All Datasets", ""));
        datasets.forEach(dataset => datasetFilter.add(new Option(dataset, dataset)));
        datasetFilter.value = datasets.includes(previous) ? previous : "";

        // Remove incompatible Dataset header selections when scope changes.
        if (columnFilters.has("dataset")) {
            const selected = [...columnFilters.get("dataset")]
                .filter(dataset => datasets.includes(dataset));
            if (!selected.length || selected.length === datasets.length) {
                columnFilters.delete("dataset");
            } else {
                columnFilters.set("dataset", new Set(selected));
            }
        }
    }


    // Apply search and filters

    function applyFilters() {

        const search = searchInput.value.trim().toLowerCase();

        const dataset = datasetFilter.value;
        const type = typeFilter.value;

        filteredRecords = allRecords.filter(record => {

            const matchesSearch = columns.some(column =>

                String(record[column] ?? "")
                    .toLowerCase()
                    .includes(search)

            );

            const matchesDataset =
                !dataset || record.dataset === dataset;

            const matchesType =
                !type || record.type === type;

            return matchesCommonScope(record) &&
                   matchesSearch &&
                   matchesDataset &&
                   matchesType &&
                   matchesColumnFilters(record);

        });

        if (sortColumn !== null) {

            filteredRecords.sort((a, b) =>
                sortDirection * collator.compare(
                    columnValue(a, sortColumn),
                    columnValue(b, sortColumn)
                )
            );

        }

        currentPage = 1;

        updateHeaderButtons();
        renderTable();

    }


    // Get column value

    function columnValue(record, column) {

        return String(record[column] ?? "");

    }


    // Match column filters

    function matchesColumnFilters(record, except = null) {

        return [...columnFilters].every(([column, selected]) =>
            column === except ||
            selected.has(columnValue(record, column))
        );

    }


    // Close column filter menu

    function closeColumnMenu(restoreFocus = false) {

        if (activeMenu) {
            activeMenu.remove();
        }

        if (activeButton) {

            activeButton.setAttribute("aria-expanded", "false");

            if (restoreFocus) {
                activeButton.focus();
            }

        }

        activeMenu = null;
        activeButton = null;

    }


    // Update column header buttons

    function updateHeaderButtons() {

        headerButtons.forEach((button, column) => {

            button.classList.toggle(
                "is-filtered",
                columnFilters.has(column)
            );

            button.classList.toggle(
                "is-sorted",
                sortColumn === column
            );

            button.querySelector(
                ".column-sort-indicator"
            ).textContent =
                sortColumn === column
                    ? (sortDirection === 1 ? "↑" : "↓")
                    : "";

            button.closest("th").setAttribute(
                "aria-sort",
                sortColumn === column
                    ? (sortDirection === 1
                        ? "ascending"
                        : "descending")
                    : "none"
            );

        });

    }


    // Initialize column filter buttons

    function initializeColumnFilters() {

        document.querySelectorAll(
            "#dictionary-table thead th"
        ).forEach((th, index) => {

            const column = columns[index];
            if (!column) {
                                return;
                         }
            const title = th.textContent.trim();

            const button = document.createElement("button");

            button.type = "button";
            button.className = "column-filter-button";

            button.setAttribute(
                "aria-label",
                `Sort and filter ${title}`
            );

            button.setAttribute("aria-expanded", "false");

            button.innerHTML = `
                <span class="column-sort-indicator"
                      aria-hidden="true"></span>

                <svg width="14"
                     height="14"
                     viewBox="0 0 24 24"
                     fill="none"
                     stroke="currentColor"
                     stroke-width="1.8"
                     aria-hidden="true">

                    <path d="M4 5h16l-6 7v6l-4 2v-8z"/>

                </svg>
            `;

            button.addEventListener("click", () => {

                if (activeButton === button) {

                    closeColumnMenu(true);

                } else {

                    openColumnMenu(column, title, button);

                }

            });

            th.appendChild(button);

            headerButtons.set(column, button);

        });

        updateHeaderButtons();


        // Close menu when clicking outside

        document.addEventListener("click", event => {

            if (
                activeMenu &&
                !activeMenu.contains(event.target) &&
                !activeButton.contains(event.target)
            ) {

                closeColumnMenu();

            }

        });


        // Close menu with Escape

        document.addEventListener("keydown", event => {

            if (event.key === "Escape" && activeMenu) {

                closeColumnMenu(true);

            }

        });


        // Close menu when resizing or scrolling

        window.addEventListener("resize", () => {

            closeColumnMenu();

        });

        window.addEventListener("scroll", event => {

            if (
                activeMenu &&
                !activeMenu.contains(event.target)
            ) {

                closeColumnMenu();

            }

        }, true);

    }


    // Open column filter menu

    function openColumnMenu(column, title, button) {

        closeColumnMenu();


        // Unique column values

        const values = [...new Set(
            (column === "dataset" ? allRecords.filter(matchesCommonScope) : allRecords)
                .map(record => columnValue(record, column))
        )].sort(collator.compare);

        const selected = new Set(
            columnFilters.get(column) ?? values
        );


        // Create menu

        const menu = document.createElement("div");

        menu.className = "column-filter-menu";

        menu.setAttribute("role", "group");

        menu.setAttribute(
            "aria-label",
            `Filter ${title}`
        );

        activeMenu = menu;
        activeButton = button;

        button.setAttribute("aria-expanded", "true");


        // Create menu button

        function addButton(
            text,
            action,
            parent = menu,
            className = ""
        ) {

            const item = document.createElement("button");

            item.type = "button";
            item.textContent = text;
            item.className = className;

            item.addEventListener("click", action);

            parent.appendChild(item);

            return item;

        }


        // Sort column

        function sort(direction) {

            sortColumn = column;
            sortDirection = direction;

            closeColumnMenu(true);

            applyFilters();

        }

        addButton("↑  Sort A to Z", () => sort(1));

        addButton("↓  Sort Z to A", () => sort(-1));


        // Clear individual column filter

        addButton("Clear column filter", () => {

            columnFilters.delete(column);

            closeColumnMenu(true);

            applyFilters();

        });


        // Search within column

        const search = document.createElement("input");

        search.type = "search";

        search.placeholder =
            `Search ${title.toLowerCase()}...`;

        search.setAttribute(
            "aria-label",
            `Search ${title} values`
        );

        menu.appendChild(search);


        // Select all visible values

        const selectAllLabel = document.createElement("label");

        const selectAll = document.createElement("input");

        selectAll.type = "checkbox";

        selectAllLabel.append(
            selectAll,
            document.createTextNode("Select all shown")
        );

        menu.appendChild(selectAllLabel);


        // Column values list

        const list = document.createElement("div");

        list.className = "column-filter-values";

        menu.appendChild(list);

        let visible = [];


        // Update Select All checkbox

        function updateSelectAll() {

            const count = visible.filter(value =>
                selected.has(value)
            ).length;

            selectAll.checked =
                visible.length > 0 &&
                count === visible.length;

            selectAll.indeterminate =
                count > 0 &&
                count < visible.length;

            selectAll.disabled =
                visible.length === 0;

        }


        // Render column values

        function renderValues() {

            const query =
                search.value.trim().toLowerCase();

            visible = values.filter(value =>

                (value || "(Blank)")
                    .toLowerCase()
                    .includes(query)

            );

            list.replaceChildren();

            const fragment =
                document.createDocumentFragment();

            visible.forEach(value => {

                const label =
                    document.createElement("label");

                const checkbox =
                    document.createElement("input");

                checkbox.type = "checkbox";

                checkbox.checked =
                    selected.has(value);

                checkbox.addEventListener("change", () => {

                    if (checkbox.checked) {

                        selected.add(value);

                    } else {

                        selected.delete(value);

                    }

                    updateSelectAll();

                });

                const text =
                    document.createElement("span");

                text.textContent =
                    value || "(Blank)";

                label.append(checkbox, text);

                fragment.appendChild(label);

            });

            list.appendChild(fragment);

            if (!visible.length) {

                list.textContent = "No matching values.";

            }

            updateSelectAll();

        }


        // Column search event

        search.addEventListener("input", renderValues);


        // Select All event

        selectAll.addEventListener("change", () => {

            visible.forEach(value => {

                if (selectAll.checked) {

                    selected.add(value);

                } else {

                    selected.delete(value);

                }

            });

            renderValues();

        });


        // Menu actions

        const actions = document.createElement("div");

        actions.className = "column-filter-actions";

        menu.appendChild(actions);


        // Cancel

        addButton(
            "Cancel",
            () => closeColumnMenu(true),
            actions
        );


        // Apply column filter

        addButton("Apply", () => {

            if (selected.size === values.length) {

                columnFilters.delete(column);

            } else {

                columnFilters.set(column, selected);

            }

            closeColumnMenu(true);

            applyFilters();

        }, actions, "column-filter-apply");


        // Render and position menu

        renderValues();

        document.body.appendChild(menu);

        const rect = button.getBoundingClientRect();

        const width = menu.offsetWidth;
        const height = menu.offsetHeight;

        menu.style.left = `${Math.max(
            8,
            Math.min(
                rect.left,
                window.innerWidth - width - 8
            )
        )}px`;

        menu.style.top = `${Math.max(
            8,
            Math.min(
                rect.bottom + 6,
                window.innerHeight - height - 8
            )
        )}px`;

        search.focus({
            preventScroll: true
        });

    }


    // Empty table message

    function showEmptyState(message) {

        tableBody.replaceChildren();

        const row = tableBody.insertRow();
        const cell = row.insertCell();

        cell.colSpan = columns.length + 1;
        cell.classList.add("empty-state");
        cell.textContent = message;

    }


    // Render dictionary table

    function renderTable() {

        tableBody.replaceChildren();

        const total = filteredRecords.length;

        const totalPages = Math.ceil(total / rowsPerPage);

        currentPage = Math.max(
            1,
            Math.min(currentPage, totalPages || 1)
        );

        const start = (currentPage - 1) * rowsPerPage;
        const end = Math.min(start + rowsPerPage, total);

        const records = filteredRecords.slice(start, end);

        if (total === 0) {

            showEmptyState("No matching variables found.");

        } else {

            records.forEach(record => {

                const row = tableBody.insertRow();

                columns.forEach(column => {

                    const cell = row.insertCell();

                    const value = record[column];

                    cell.textContent =
                        value === null ||
                        value === undefined ||
                        value === ""
                            ? "—"
                            : String(value);


                    // Edit variable button

                    if (column === "variable") {

                        const editButton =
                            document.createElement("button");

                        editButton.type = "button";
                        editButton.className = "edit-variable-button";
                        editButton.title = "Edit variable";

                        editButton.setAttribute(
                            "aria-label",
                            `Edit ${scopeLabel(record)} / ${record.variable}`
                        );

                        editButton.innerHTML = `
                            <svg width="15"
                                 height="15"
                                 viewBox="0 0 24 24"
                                 fill="none"
                                 stroke="currentColor"
                                 stroke-width="1.7"
                                 stroke-linecap="round"
                                 stroke-linejoin="round"
                                 aria-hidden="true">

                                <path d="M12 20h9"/>
                                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L9 17l-4 1 1-4z"/>

                            </svg>
                        `;

                        editButton.addEventListener("click", () => {

                            openEditDialog(record);

                        });

                row.editButton = editButton;

                                    }

                                });

                                // Delete variable button

                                const actionCell = row.insertCell();

                                actionCell.className = "actions-column";

                                const deleteButton = document.createElement("button");

                                deleteButton.type = "button";
                                deleteButton.className = "delete-variable-button";
                                deleteButton.title = "Delete variable";

                                deleteButton.setAttribute(
                                    "aria-label",
                                    `Delete ${scopeLabel(record)} / ${record.variable}`
                                );

                                deleteButton.innerHTML = `
                                    <svg width="15" height="15"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke="currentColor"
                                        stroke-width="1.7"
                                        stroke-linecap="round"
                                        stroke-linejoin="round"
                                        aria-hidden="true">

                                        <path d="M3 6h18"/>
                                        <path d="M8 6V4h8v2"/>
                                        <path d="M19 6l-1 14H6L5 6"/>
                                        <path d="M10 10v6M14 10v6"/>

                                    </svg>
                                `;

                                deleteButton.addEventListener("click", () => {

                                    openChangeDialog("delete", record);

                                });

                                actionCell.append(row.editButton, deleteButton);

                            });

        }

        resultCount.textContent =
            `${total.toLocaleString()} of ` +
            `${allRecords.length.toLocaleString()} variables`;

        pageInfo.textContent = total
            ? `Showing ${(start + 1).toLocaleString()}–` +
              `${end.toLocaleString()} of ${total.toLocaleString()}`
            : "Showing 0 variables";

        renderPagination();

    }


    // Create page button

    function createPageButton(page) {

        const button = document.createElement("button");

        button.textContent = page;

        button.setAttribute(
            "aria-label",
            `Go to page ${page}`
        );

        if (page === currentPage) {

            button.classList.add("active");

            button.setAttribute(
                "aria-current",
                "page"
            );

        }

        button.addEventListener("click", () => {

            currentPage = page;

            renderTable();

        });

        return button;

    }


    // Create pagination ellipsis

    function createEllipsis() {

        const ellipsis = document.createElement("span");

        ellipsis.textContent = "…";
        ellipsis.classList.add("pagination-ellipsis");

        return ellipsis;

    }


    // Render pagination

    function renderPagination() {

        const totalPages = Math.ceil(
            filteredRecords.length / rowsPerPage
        );

        pageNumbers.replaceChildren();

        previousPage.disabled = currentPage <= 1;

        nextPage.disabled =
            totalPages === 0 ||
            currentPage >= totalPages;

        if (totalPages === 0) {
            return;
        }

        let pages = [];

        if (totalPages <= 7) {

            pages = Array.from(
                { length: totalPages },
                (_, index) => index + 1
            );

        } else if (currentPage <= 4) {

            pages = [
                1, 2, 3, 4, 5,
                "...",
                totalPages
            ];

        } else if (currentPage >= totalPages - 3) {

            pages = [
                1,
                "...",
                totalPages - 4,
                totalPages - 3,
                totalPages - 2,
                totalPages - 1,
                totalPages
            ];

        } else {

            pages = [
                1,
                "...",
                currentPage - 1,
                currentPage,
                currentPage + 1,
                "...",
                totalPages
            ];

        }

        pages.forEach(page => {

            if (page === "...") {

                pageNumbers.appendChild(
                    createEllipsis()
                );

            } else {

                pageNumbers.appendChild(
                    createPageButton(page)
                );

            }

        });

    }


    // Search events

    searchButton.addEventListener("click", applyFilters);

    searchInput.addEventListener("keydown", event => {

        if (event.key === "Enter") {

            event.preventDefault();

            applyFilters();

        }

    });

    searchInput.addEventListener("input", () => {

        if (searchInput.value.trim() === "") {

            applyFilters();

        }

    });


    // Filter events

    commonFilter.addEventListener("change", () => {
        closeColumnMenu();
        populateDatasetFilter();
        applyFilters();
    });
    datasetFilter.addEventListener("change", applyFilters);

    typeFilter.addEventListener("change", applyFilters);


    // Clear search, filters, and sorting

    clearFilters.addEventListener("click", () => {

        searchInput.value = "";
        datasetFilter.value = "";
        commonFilter.value = "";
        typeFilter.value = "";

        columnFilters.clear();
        populateDatasetFilter();

        sortColumn = null;
        sortDirection = 1;

        closeColumnMenu();

        applyFilters();

    });


    // Rows per page

    rowsPerPageSelect.addEventListener("change", () => {

        rowsPerPage = Number(rowsPerPageSelect.value);

        currentPage = 1;

        renderTable();

    });


    // Previous page

    previousPage.addEventListener("click", () => {

        if (currentPage > 1) {

            currentPage--;

            renderTable();

        }

    });


    // Next page

    nextPage.addEventListener("click", () => {

        const totalPages = Math.ceil(
            filteredRecords.length / rowsPerPage
        );

        if (currentPage < totalPages) {

            currentPage++;

            renderTable();

        }

    });


    
// ======================================================
// DICTIONARY CHANGE REQUEST FORM
// ======================================================


// Open edit form

function openEditDialog(record) {

    openChangeDialog("edit", record);

}


// Open Add, Edit or Delete form

function openChangeDialog(mode, record = null) {

    closeColumnMenu();

    changeMode = mode;
    originalRecord = record ? { ...record } : null;
    newVariableId = mode === "add" ? createRequestId() : null;

    const isAdd = mode === "add";
    const isDelete = mode === "delete";

    // Configure required field labels

    editForm.querySelector('label[for="edit-dataset"]').textContent =
        isAdd ? "Dataset *" : "Dataset";

    editForm.querySelector('label[for="edit-variable"]').textContent =
        isDelete ? "Variable" : "Variable *";

    editForm.reset();

    editError.hidden = true;
    editError.textContent = "";

    const titles = {
        add: "Add Variable",
        edit: "Edit Variable",
        delete: "Delete Variable"
    };

    const subtitles = {
        add: "Propose a new variable for the data dictionary.",
        edit: "Propose changes to the data dictionary.",
        delete: "Request removal of an existing variable."
    };

    editTitle.textContent = titles[mode];
    editSubtitle.textContent = subtitles[mode];


    // Configure separate Common Code and Dataset fields
    editCommonCode.hidden = isAdd;
    editCommonCode.disabled = isAdd;
    addCommonCode.hidden = !isAdd;
    addCommonCode.disabled = !isAdd;
    editCommonCode.value = record ? (record.common_code || "Independent Dataset") : "";
    editForm.querySelector('#common-code-label').htmlFor = isAdd ? "add-common-code" : "edit-common-code";
    editForm.querySelector('label[for="edit-dataset"]').textContent = isAdd ? "Dataset *" : "Dataset";
    editDataset.hidden = isAdd;
    editDataset.disabled = isAdd;
    addDataset.hidden = !isAdd;
    addDataset.disabled = !isAdd;
    addDataset.required = isAdd;
    editDataset.value = record?.dataset ?? "";

    if (isAdd) {
        addCommonCode.replaceChildren(new Option("Independent Dataset", "independent"));
        [...new Set(allRecords.map(item => item.common_code).filter(Boolean))]
            .sort(collator.compare).forEach(code => addCommonCode.add(new Option(code, "code:" + code)));
        addCommonCode.value = commonFilter.value || "independent";
        populateAddDatasets(datasetFilter.value);
    }


    // Configure variable field

    editVariable.readOnly = isDelete;
    editVariable.value = record?.variable ?? "";


    // Configure variable details

    variableDetails.hidden = isDelete;
    deleteNotice.hidden = !isDelete;

    Object.values(editFields).forEach(element => {

        element.disabled = isDelete;

    });


    // Populate available types

    const types = [...new Set(
        allRecords.map(item => item.type).filter(Boolean)
    )].sort(collator.compare);

    editFields.type.replaceChildren(
        new Option("Select type", "")
    );

    types.forEach(type => {

        editFields.type.add(new Option(type, type));

    });


    // Populate existing values or empty fields

    Object.entries(editFields).forEach(([field, element]) => {

        element.value = String(record?.[field] ?? "");

    });

    editReason.value = "";

    validateEditForm();

    editDialog.showModal();

    if (isAdd) {

        addDataset.focus();

    } else if (isDelete) {

        editReason.focus();

    } else {

        editFields.label.focus();

    }

}


// Get proposed variable record

function getProposedRecord() {

    return {

        variable_id: changeMode === "add" ? newVariableId : originalRecord.variable_id,
        common_code: changeMode === "add" ? selectedScope()[0] : originalRecord.common_code,
        dataset: changeMode === "add" ? selectedScope()[1] : originalRecord.dataset,

        variable: editVariable.value.trim(),

        label: editFields.label.value.trim(),

        type: editFields.type.value.trim(),

        values: editFields.values.value.trim(),

        description: editFields.description.value.trim()

    };

}


// Identify modified fields

function getEditChanges() {

    const changes = {};

    const fields = {
        variable: editVariable,
        ...editFields
    };

    Object.entries(fields).forEach(([field, element]) => {

        const oldValue = String(originalRecord[field] ?? "");
        const newValue = element.value.trim();

        if (oldValue.trim() !== newValue) {

            changes[field] = {
                old: oldValue,
                new: newValue
            };

        }

    });

    return changes;

}


// Validate change request

function validateEditForm() {

    editError.hidden = true;
    editError.textContent = "";
    labelWarning.hidden = true;
    editSubmit.disabled = true;

    if (!changeMode) return;

    const hasReason = editReason.value.trim() !== "";

    // Validate Delete request

    if (changeMode === "delete") {

        editSubmit.disabled = !(originalRecord && hasReason);

        return;

    }

    // Validate required fields

    const hasLabel = editFields.label.value.trim() !== "";
    const hasType = editFields.type.value.trim() !== "";

    const proposed = getProposedRecord();

    const existing = changeMode === "edit"
        ? findPendingRequest(originalRecord)
        : pendingChanges.find(request =>
            request.id === editingPendingId
        );

    // Preserve earlier pending edits

    if (
        changeMode === "edit" &&
        existing?.action === "edit" &&
        existing.id !== editingPendingId
    ) {

        const merged = getPendingRecord(existing);

        Object.entries(getEditChanges()).forEach(
            ([field, change]) => {
                merged[field] = change.new;
            }
        );

        Object.assign(proposed, merged);

    }

    const normalize = value =>
        String(value ?? "").trim().toLowerCase();

    const ownKey = changeMode === "edit"
        ? getRecordKey(originalRecord)
        : null;

    // Check published dictionary

    const others = allRecords.filter(record =>
        getRecordKey(record) !== ownKey
    );

    // Check other pending requests

    const pendingOthers = pendingChanges
        .filter(request =>
            request.id !== existing?.id &&
            request.action !== "delete"
        )
        .map(getPendingRecord);

    const candidates = [...others, ...pendingOthers]
        .filter(record =>
            normalize(record.common_code) === normalize(proposed.common_code) &&
            normalize(record.dataset) ===
            normalize(proposed.dataset)
        );

    // Validate SAS variable name

    const validName =
        /^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(
            proposed.variable
        );

    // Check duplicate variable name

    const duplicate = candidates.some(record =>
        normalize(record.variable) ===
        normalize(proposed.variable)
    ) || (
        changeMode === "add" &&
        pendingChanges.some(request =>
            request.id !== existing?.id &&
            getRecordKey(request) === getRecordKey(proposed)
        )
    );

    // Check duplicate label

    const duplicateLabel =
        proposed.label &&
        candidates.some(record =>
            normalize(record.label) ===
            normalize(proposed.label)
        );

    // Display blocking errors

    if (proposed.variable && !validName) {

        editError.textContent =
            "Use a valid SAS variable name (1–32 characters).";

    } else if (
        proposed.dataset &&
        proposed.variable &&
        duplicate
    ) {

        editError.textContent =
            "This variable name already exists in " +
            "the selected dataset or Pending Changes.";

    }

    editError.hidden = !editError.textContent;

    // Display non-blocking label warning

    labelWarning.hidden = !duplicateLabel;

    const hasChanges =
        changeMode === "add" ||
        Object.keys(getEditChanges()).length > 0;

    editSubmit.disabled = !(

        proposed.dataset &&
        validName &&
        !duplicate &&
        hasLabel &&
        hasType &&
        hasReason &&
        hasChanges

    );

}


// Open Add form

addVariable.addEventListener("click", () => {

    openChangeDialog("add");

});


// Form events

addCommonCode.addEventListener("change", () => {
    populateAddDatasets();
    validateEditForm();
});

editForm.addEventListener("input", validateEditForm);

editForm.addEventListener("change", validateEditForm);


// Cancel request

editCancel.addEventListener("click", () => {

    editDialog.close();

});


// Reset state when dialog closes

editDialog.addEventListener("close", () => {

    originalRecord = null;
    changeMode = null;

    editSubmit.disabled = true;

});



// ======================================================
// PENDING CHANGES
// ======================================================

const pendingButton = document.getElementById("pending-changes");
const pendingCount = document.getElementById("pending-count");
const pendingDialog = document.getElementById("pending-dialog");
const pendingList = document.getElementById("pending-list");
const pendingStatus = document.getElementById("pending-status");
const pendingClear = document.getElementById("pending-clear");
const pendingClose = document.getElementById("pending-close");
const pendingSubmit = document.getElementById("pending-submit");

const storageKey = "ctsdmc-data-dictionary-pending-v2";
// Legacy pending requests remain untouched in the v1 storage key.

let pendingChanges = [];
let editingPendingId = null;
const selectedPendingIds = new Set();
const pendingSelection = document.getElementById("pending-selection");
const pendingSelectAll = document.getElementById("pending-select-all");
const pendingSelectedCount = document.getElementById("pending-selected-count");

function getSelectedPendingRequests() {
    return pendingChanges.filter(request => selectedPendingIds.has(request.id));
}

function updatePendingSelection() {
    const validIds = new Set(pendingChanges.map(request => request.id));
    for (const id of selectedPendingIds) {
        if (!validIds.has(id)) selectedPendingIds.delete(id);
    }
    const total = pendingChanges.length;
    const selected = getSelectedPendingRequests().length;
    pendingSelection.hidden = total === 0;
    pendingSelectAll.checked = total > 0 && selected === total;
    pendingSelectAll.indeterminate = selected > 0 && selected < total;
    pendingSelectedCount.textContent = `${selected} of ${total} changes selected`;
    pendingSubmit.textContent = `Submit Selected (${selected})`;
    pendingSubmit.disabled = selected === 0;
    pendingList.querySelectorAll(".pending-request-checkbox").forEach(input => {
        input.checked = selectedPendingIds.has(input.dataset.requestId);
    });
}

pendingSelectAll.addEventListener("change", () => {
    selectedPendingIds.clear();
    if (pendingSelectAll.checked) {
        pendingChanges.forEach(request => selectedPendingIds.add(request.id));
    }
    updatePendingSelection();
});


// ======================================================
// HELPER FUNCTIONS
// ======================================================


// Create unique request ID

function createRequestId() {

    if (window.crypto?.randomUUID) {
        return window.crypto.randomUUID();
    }

    return Date.now().toString(36) + "-" +
        Math.random().toString(36).slice(2);

}


// Identify a variable within a dataset

function getRecordKey(record) {

    return JSON.stringify([
        String(record.common_code ?? "").trim().toLowerCase(),
        String(record.dataset).trim().toLowerCase(),
        String(record.variable).trim().toLowerCase()
    ]);

}


// Find existing pending request

function findPendingRequest(record) {

    const key = getRecordKey(record);

    return pendingChanges.find(request =>
        getRecordKey(request) === key
    );

}


// Compare original and proposed records

function compareRecords(oldRecord, newRecord) {

    const changes = {};

    ["variable", ...Object.keys(editFields)].forEach(field => {

        const oldValue = String(oldRecord[field] ?? "");
        const newValue = String(newRecord[field] ?? "").trim();

        if (oldValue.trim() !== newValue) {

            changes[field] = {
                old: oldValue,
                new: newValue
            };

        }

    });

    return changes;

}


// Get proposed record from a pending request

function getPendingRecord(request) {

    if (request.action === "add") {

        return { ...request.new_record };

    }

    const record = { ...request.old_record };

    if (request.action === "edit") {

        Object.entries(request.changes).forEach(([field, change]) => {

            record[field] = change.new;

        });

    }

    return record;

}


// ======================================================
// LOCAL STORAGE
// ======================================================


// Load saved requests

function loadPendingChanges() {

    try {

        const saved = localStorage.getItem(storageKey);

        if (!saved) {
            return;
        }

        const parsed = JSON.parse(saved);

        if (!Array.isArray(parsed)) {
            throw new Error("Invalid pending changes format.");
        }

        const keys = new Set();
        const ids = new Set();

        parsed.forEach(request => {

            if (
                !request ||
                typeof request.id !== "string" ||
                typeof request.variable_id !== "string" ||
                !request.variable_id ||
                typeof request.common_code !== "string" ||
                typeof request.dataset !== "string" ||
                typeof request.variable !== "string" ||
                typeof request.reason !== "string" ||
                !["add", "edit", "delete"].includes(request.action)
            ) {
                throw new Error("Invalid pending request.");
            }

            if (
                request.action === "add" &&
                !request.new_record
            ) {
                throw new Error("Missing proposed record.");
            }

            if (
                request.action !== "add" &&
                !request.old_record
            ) {
                throw new Error("Missing original record.");
            }

            if (
                request.action === "edit" &&
                (
                    !request.changes ||
                    typeof request.changes !== "object" ||
                    Object.keys(request.changes).length === 0
                )
            ) {
                throw new Error("Missing proposed changes.");
            }

            const key = getRecordKey(request);

            if (keys.has(key) || ids.has(request.id)) {
                throw new Error("Duplicate pending request.");
            }

            keys.add(key);
            ids.add(request.id);

        });

        pendingChanges = parsed;

    } catch (error) {

        console.error(error);

        alert(
            "Saved pending changes could not be loaded. " +
            "The original stored data has not been deleted."
        );

        throw error;

    }

}


// Save requests

function savePendingChanges(nextChanges) {

    try {

        localStorage.setItem(
            storageKey,
            JSON.stringify(nextChanges)
        );

        pendingChanges = nextChanges;

        updatePendingCount();

        return true;

    } catch (error) {

        console.error(error);

        alert(
            "Unable to save pending changes. " +
            "Your previous pending changes have been preserved."
        );

        return false;

    }

}


// Update request counter

function updatePendingCount() {

    pendingCount.textContent = pendingChanges.length;

    pendingClear.disabled = pendingChanges.length === 0;
    updatePendingSelection();

}


// ======================================================
// PENDING REQUEST MANAGEMENT
// ======================================================


// Add or update a pending request

function savePendingRequest(request) {

    const existing =
    pendingChanges.find(item =>
        item.id === editingPendingId
    ) ?? findPendingRequest(request);

    let nextChanges = [...pendingChanges];

    if (existing) {

        const index = nextChanges.findIndex(item =>
            item.id === existing.id
        );

        nextChanges[index] = {
            ...request,
            id: existing.id,
            created_at: existing.created_at,
            updated_at: new Date().toISOString()
        };

    } else {

        nextChanges.push({
            ...request,
            id: createRequestId(),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
        });

    }

    const saved = savePendingChanges(nextChanges);
    if (saved && !existing) {
        selectedPendingIds.add(nextChanges[nextChanges.length - 1].id);
        updatePendingSelection();
    }
    return saved;

}


// Remove a pending request

function removePendingRequest(id) {

    const nextChanges = pendingChanges.filter(request =>
        request.id !== id
    );

    return savePendingChanges(nextChanges);

}


// ======================================================
// PENDING REQUEST DETAILS
// ======================================================

const fieldLabels = {
    common_code: "Common Code",
    dataset: "Dataset",
    variable: "Variable",
    label: "Label",
    type: "Type",
    values: "Values / Coding",
    description: "Description"
};


function displayValue(value) {

    return String(value ?? "") || "—";

}


// Format request details

function formatRequestDetails(request) {

    const lines = [];

    if (request.action === "edit") {

        Object.entries(request.changes).forEach(([field, change]) => {

            lines.push(
                `${fieldLabels[field] ?? field}:`,
                `    Current: ${displayValue(change.old)}`,
                `    Proposed: ${displayValue(change.new)}`,
                ""
            );

        });

    } else {

        const record = request.action === "add"
            ? request.new_record
            : request.old_record;

        Object.entries(fieldLabels).forEach(([field, label]) => {

            lines.push(
                `${label}: ${displayValue(record[field])}`
            );

        });

        lines.push("");

    }

    lines.push(
        `Reason: ${request.reason}`
    );

    return lines.join("\n");

}


// ======================================================
// EDIT EXISTING PENDING REQUEST
// ======================================================

function editPendingRequest(request) {

    pendingDialog.close();

    if (request.action === "add") {

        openChangeDialog("add");

        editingPendingId = request.id;

        newVariableId = request.variable_id;
        addCommonCode.value = request.common_code ? "code:" + request.common_code : "independent";
        populateAddDatasets(request.dataset);
        addCommonCode.disabled = true;
        addDataset.disabled = true;

        editVariable.value = request.variable;
        editVariable.readOnly = false;

        Object.entries(editFields).forEach(([field, element]) => {

            element.value = String(
                request.new_record[field] ?? ""
            );

        });

    } else if (request.action === "edit") {

        openChangeDialog("edit", request.old_record);

        editingPendingId = request.id;

        const proposed = getPendingRecord(request);
        editVariable.value = proposed.variable;

        Object.entries(editFields).forEach(([field, element]) => {

            element.value = String(
                proposed[field] ?? ""
            );

        });

    } else {

        openChangeDialog("delete", request.old_record);

        editingPendingId = request.id;

    }

    editReason.value = request.reason;

    validateEditForm();

}


// ======================================================
// RENDER PENDING CHANGES
// ======================================================

function renderPendingChanges() {

    pendingList.replaceChildren();

    updatePendingCount();

    if (pendingChanges.length === 0) {

        const empty = document.createElement("div");

        empty.className = "pending-empty";

        empty.textContent = "No pending changes.";

        pendingList.appendChild(empty);

        pendingStatus.textContent = "";

        return;

    }

    const fragment = document.createDocumentFragment();

    pendingChanges.forEach(request => {

        const item = document.createElement("div");

        item.className = "pending-item";


        // Request header

        const header = document.createElement("div");

        header.className = "pending-item-header";

        const title = document.createElement("div");

        title.className = "pending-item-title";

        const action = request.action.toUpperCase();

        title.textContent =
            `${action} — ${scopeLabel(request)} / ${request.variable}`;


        // Request controls

        const controls = document.createElement("div");

        controls.className = "pending-item-controls";


        // Edit pending request

        const editButton = document.createElement("button");

        editButton.type = "button";

        editButton.textContent = "Edit";

        editButton.addEventListener("click", () => {

            editPendingRequest(request);

        });


        // Remove pending request

        const removeButton = document.createElement("button");

        removeButton.type = "button";

        removeButton.textContent = "Remove";

        removeButton.addEventListener("click", () => {

            const confirmed = confirm(
                `Remove the pending request for ` +
                `${scopeLabel(request)} / ${request.variable}?`
            );

            if (!confirmed) {
                return;
            }

            if (removePendingRequest(request.id)) {

                renderPendingChanges();

            }

        });

        controls.append(editButton, removeButton);

        const selection = document.createElement("label");
        selection.className = "pending-item-selection";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.className = "pending-request-checkbox";
        checkbox.dataset.requestId = request.id;
        checkbox.checked = selectedPendingIds.has(request.id);
        checkbox.addEventListener("change", () => {
            if (checkbox.checked) selectedPendingIds.add(request.id);
            else selectedPendingIds.delete(request.id);
            updatePendingSelection();
        });
        selection.append(checkbox, title);
        header.append(selection, controls);


        // Expandable request details

        const details = document.createElement("details");

        const summary = document.createElement("summary");

        summary.textContent = "View details";

        const content = document.createElement("pre");

        content.textContent = formatRequestDetails(request);

        details.append(summary, content);

        item.append(header, details);

        fragment.appendChild(item);

    });

    pendingList.appendChild(fragment);

    const count = pendingChanges.length;

    pendingStatus.textContent =
        `${count} pending ${count === 1 ? "change" : "changes"}. ` +
        "Your requests are saved in this browser.";

}


// ======================================================
// HANDLE CHANGE REQUESTS
// ======================================================

editForm.addEventListener("submit", event => {

    event.preventDefault();

    validateEditForm();

    if (editSubmit.disabled) {
        return;
    }

    const request = {

        action: changeMode,

        variable_id: changeMode === "add" ? newVariableId : originalRecord.variable_id,
        common_code: changeMode === "add" ? selectedScope()[0] : originalRecord.common_code,
        dataset: changeMode === "add" ? selectedScope()[1] : originalRecord.dataset,

        variable: changeMode === "add"
        ? editVariable.value.trim()
        : originalRecord.variable,

        reason: editReason.value.trim()

    };

    const existing =
    pendingChanges.find(item =>
        item.id === editingPendingId
    ) ?? findPendingRequest(request);


    // Prevent duplicate Add requests

    if (
        changeMode === "add" &&
        existing &&
        existing.id !== editingPendingId
    ) {

        editError.textContent =
            "A pending request already exists for this variable. " +
            "Open Pending Changes to review or edit it.";

        editError.hidden = false;

        return;

    }


    // Prevent Edit after Delete

    if (
        changeMode === "edit" &&
        existing?.action === "delete"
    ) {

        editError.textContent =
            "This variable has a pending Delete request. " +
            "Remove that request before editing the variable.";

        editError.hidden = false;

        return;

    }


    // Add request

    if (changeMode === "add") {

        request.new_record = getProposedRecord();

    }


    // Edit request

    if (changeMode === "edit") {

        const baseline = existing?.old_record ?? originalRecord;

        let proposed = getProposedRecord();

        if (
            existing?.action === "edit" &&
            existing.id !== editingPendingId
        ) {

            // Check that the published record has not changed

            const baselineChanges = compareRecords(
                baseline,
                originalRecord
            );

            if (Object.keys(baselineChanges).length > 0) {

                editError.textContent =
                    "The published variable has changed since " +
                    "the pending request was created. " +
                    "Review or remove the existing request first.";

                editError.hidden = false;

                return;

            }

            // Preserve earlier pending edits

            proposed = getPendingRecord(existing);

            Object.entries(getEditChanges()).forEach(([field, change]) => {

                proposed[field] = change.new;

            });

        }

        request.old_record = { ...baseline };

        request.changes = compareRecords(
            baseline,
            proposed
        );

        if (Object.keys(request.changes).length === 0) {

            editError.textContent =
                "No changes remain. Remove the pending request " +
                "if you no longer want to submit it.";

            editError.hidden = false;

            return;

        }

    }


    // Delete request

    if (changeMode === "delete") {

        if (existing?.action === "add") {

            const confirmed = confirm(
                "This variable has not been added to the dictionary. " +
                "Cancel its pending Add request?"
            );

            if (!confirmed) {
                return;
            }

            if (removePendingRequest(existing.id)) {

                editDialog.close();

            }

            return;

        }

        if (existing?.action === "edit") {

            const baselineChanges = compareRecords(
                existing.old_record,
                originalRecord
            );

            if (Object.keys(baselineChanges).length > 0) {

                editError.textContent =
                    "The published variable has changed since " +
                    "the pending request was created. " +
                    "Review or remove the existing request first.";

                editError.hidden = false;

                return;

            }

            const confirmed = confirm(
                "This variable has a pending Edit request. " +
                "Replace it with a Delete request?"
            );

            if (!confirmed) {
                return;
            }

        }

        if (
            existing?.action === "delete" &&
            existing.id !== editingPendingId
        ) {

            editError.textContent =
                "A Delete request already exists for this variable. " +
                "Open Pending Changes to review or edit it.";

            editError.hidden = false;

            return;

        }

        request.old_record = {
            ...(existing?.old_record ?? originalRecord)
        };

    }


    // Save request

    if (savePendingRequest(request)) {

        editDialog.close();

    }

});


// Reset pending edit state

editDialog.addEventListener("close", () => {

    editingPendingId = null;

});


// ======================================================
// PENDING DIALOG EVENTS
// ======================================================


// Open Pending Changes

pendingButton.addEventListener("click", () => {

    closeColumnMenu();

    renderPendingChanges();

    pendingDialog.showModal();

});


// Close Pending Changes

pendingClose.addEventListener("click", () => {

    pendingDialog.close();

});


// Clear all pending requests

pendingClear.addEventListener("click", () => {

    if (pendingChanges.length === 0) {
        return;
    }

    const confirmed = confirm(
        "Remove all pending changes? " +
        "This action cannot be undone."
    );

    if (!confirmed) {
        return;
    }

    if (savePendingChanges([])) {

        renderPendingChanges();

    }

});


// ======================================================
// SYNCHRONIZE SUBMITTED REQUESTS WITH GITHUB
// ======================================================

let isSyncing = false;
let lastSyncTime = 0;

async function syncSubmittedRequests() {

    if (
        isSyncing ||
        pendingChanges.length === 0 ||
        editDialog.open ||
        Date.now() - lastSyncTime < 5000
    ) {
        return;
    }

    isSyncing = true;
    lastSyncTime = Date.now();

    try {

        const submittedRequests = [];
        let page = 1;

        while (true) {

            const response = await fetch(
                "https://api.github.com/repos/UI-CTSDMC/" +
                "Data-Dictionary/issues?state=all&per_page=100&page=" +
                page,
                { cache: "no-cache" }
            );

            if (!response.ok) {

                throw new Error(
                    "Unable to check GitHub issues."
                );

            }

            const issues = await response.json();

            if (!Array.isArray(issues)) {

                throw new Error("Invalid GitHub response.");

            }

            for (const issue of issues) {

                if (issue.pull_request || !issue.body) {
                    continue;
                }


                if (![
                    "OWNER",
                    "MEMBER",
                    "COLLABORATOR"
                ].includes(issue.author_association)) {
                    continue;
                }

                const match = issue.body.match(
                    /```json\s*\n([\s\S]*?)\n```/
                );

                if (!match) continue;

                try {

                    const payload = JSON.parse(match[1]);

                    if (
                        payload.schema_version === 1 &&
                        Array.isArray(payload.requests)
                    ) {

                        submittedRequests.push(
                            ...payload.requests.filter(request =>
                                request &&
                                typeof request.id === "string" &&
                                typeof request.updated_at === "string"
                            )
                        );

                    }

                } catch (error) {

                    console.warn(
                        "Invalid request in Issue",
                        issue.number
                    );

                }

            }

            if (issues.length < 100) break;

            page++;

        }

        // Do not modify pending requests during editing

        if (editDialog.open) return;

        // Read the latest locally saved requests

        const saved = localStorage.getItem(storageKey);

        if (!saved) return;

        const latestRequests = JSON.parse(saved);

        if (!Array.isArray(latestRequests)) return;

        // Keep requests that have not been submitted
        // or have been modified since submission

        const remaining = latestRequests.filter(request =>

            !submittedRequests.some(submitted =>

                submitted.id === request.id &&
                submitted.updated_at === request.updated_at &&
                JSON.stringify(submitted) ===
                JSON.stringify(request)

            )

        );

        // Update local storage and the pending counter

        if (remaining.length !== latestRequests.length) {

            if (savePendingChanges(remaining)) {

                if (pendingDialog.open) {

                    renderPendingChanges();

                }

            }

        }

    } catch (error) {

        console.warn(
            "GitHub synchronization failed:",
            error
        );

    } finally {

        isSyncing = false;

    }

}


// ======================================================
// INITIALIZE PENDING CHANGES
// ======================================================

try {

    loadPendingChanges();
    if (localStorage.getItem("ctsdmc-data-dictionary-pending-v1")) {
        const legacy = JSON.parse(localStorage.getItem("ctsdmc-data-dictionary-pending-v1"));
        if (Array.isArray(legacy) && legacy.length) {
            loadingStatus.textContent = "Legacy pending requests are preserved in this browser; review and recreate them for the new dictionary.";
        }
    }

    updatePendingCount();

    pendingButton.disabled = false;

    syncSubmittedRequests();

} catch (error) {

    pendingButton.disabled = true;

    addVariable.disabled = true;

    document.querySelectorAll(
        ".edit-variable-button, .delete-variable-button"
    ).forEach(button => {

        button.disabled = true;

    });

}


// ======================================================
// SUBMIT SELECTED REQUESTS TO GITHUB
// ======================================================

pendingSubmit.addEventListener("click", () => {

    const requests = getSelectedPendingRequests();

    if (requests.length === 0) return;

    const title =
        `Data Dictionary Change Request (${requests.length})`;

    const payload = {
        schema_version: 1,
        requests: requests
    };

    const body = [
        "## Data Dictionary Change Request",
        "",
        `Number of changes: ${requests.length}`,
        "",
        "## Request Data",
        "",
        "```json",
        JSON.stringify(payload, null, 2),
        "```"
    ].join("\n");

    const url = new URL(
        "https://github.com/UI-CTSDMC/Data-Dictionary/issues/new"
    );

    url.searchParams.set("title", title);
    url.searchParams.set("body", body);

    window.open(
        url.toString(),
        "_blank",
        "noopener,noreferrer"
    );

});


// ======================================================
// AUTOMATIC SYNCHRONIZATION
// ======================================================


// Synchronize when returning to the website

window.addEventListener("focus", () => {

    syncSubmittedRequests();

});


// Synchronize when the browser tab becomes visible

document.addEventListener("visibilitychange", () => {

    if (document.visibilityState === "visible") {

        syncSubmittedRequests();

    }

});


// Synchronize every 60 seconds while the page is visible

setInterval(() => {

    if (document.visibilityState === "visible") {

        syncSubmittedRequests();

    }

}, 60000);


updatePendingSelection();

});