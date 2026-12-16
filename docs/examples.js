
// ==========================================================
// EXAMPLES
// ==========================================================

const examples = [

  // ========================================================
  // GET DICTIONARY
  // ========================================================

  {
    name: "get_dictionary",

    description:
      "Retrieve the latest dictionary directly from GitHub or load an alternative Excel file.",

    cases: [

      {
        title: "Load the complete dictionary",
        description: "Load all worksheets into dic.",

        r: `dic <- get_dictionary()`,

        sas: `%get_dictionary();`
      },

      {
        title: "Select one worksheet",
        description: "Load only the clinical dictionary.",

        r: `dic <- get_dictionary(sheets = "clinical")`,

        sas: `%get_dictionary(sheets = "clinical");`
      },

      {
        title: "Select multiple worksheets",
        description: "Combine selected dictionaries.",

        r: `dic <- get_dictionary(
  sheets = c("demographics", "clinical"))`,

        sas: `%get_dictionary(
  sheets = ("demographics", "clinical"));`
      },

      {
        title: "Select a Common Code",
        description: "Load metadata for all datasets belonging to Common 1.",
        r: `dic <- get_dictionary(common_code = "Common 1")`,
        sas: `%get_dictionary(common_code = "Common 1");`
      },
      {
        title: "Select a dataset within a Common Code",
        description: "Load only baseline metadata from Common 1, not baseline metadata from other Common Codes.",
        r: `dic <- get_dictionary(common_code = "Common 1", dataset = "baseline")`,
        sas: `%get_dictionary(common_code = "Common 1", dataset = "baseline");`
      },
      {
        title: "Select an independent dataset",
        description: "Filter the dictionary to the clinical dataset.",
        r: `dic <- get_dictionary(dataset = "clinical")`,
        sas: `%get_dictionary(dataset = "clinical");`
      },
      {
        title: "Choose an output name",
        description: "Keep a separate dictionary for clinical variables.",

        r: `dic_clinical <- get_dictionary(
  sheets = "clinical")`,

        sas: `%get_dictionary(
  sheets = "clinical",
  out = dic_clinical);`
      },

      {
        title: "Use an alternative file",
        description:
          "Override the default GitHub path with a local Excel file or another accessible URL.",

        r: `dic <- get_dictionary(
  path = "C:/Projects/dictionary.xlsx")`,

        sas: `%get_dictionary(
  path = C:/Projects/dictionary.xlsx);`
      }

    ]
  },


    // ========================================================
  // UPDATE DICTIONARY
  // ========================================================

  {
    name: "update_dictionary",

    description:
      "Add or replace labels in the working dictionary. The central GitHub dictionary remains unchanged.",

    cases: [

      {
        title: "Update a single variable label",
        description: "Add or replace the label for a single variable.",

        r: `dic <- update_dictionary(dic,
  moca = "MoCA Score")`,

        sas: `%update_dictionary(dic,
  moca = "MoCA Score");`
      },

      {
        title: "Update a label within a Common Code and dataset",
        description: "With the complete working dictionary loaded, update patno in Common 1 / baseline without targeting the same variable in another Common Code.",
        r: `dic <- update_dictionary(dic, patno = "Participant Identifier",
  common_code = "Common 1", dataset = "baseline")`,
        sas: `%update_dictionary(dic, patno = "Participant Identifier",
  common_code = "Common 1", dataset = "baseline");`
      },
      {
        title: "Update multiple variable labels",
        description: "Add or replace labels for multiple variables in a single call.",

        r: `dic <- update_dictionary(dic,
  moca = "MoCA Score",
  age_bl = "Age at Baseline (years)",
  year = "Years Since Baseline")`,

        sas: `%update_dictionary(dic,
  moca = "MoCA Score",
  age_bl = "Age at Baseline (years)",
  year = "Years Since Baseline");`
      }

    ]
  },

    // ========================================================
  // USE DICTIONARY
  // ========================================================

  {
    name: "use_dictionary",

    description:
      "Retrieve variable labels, apply labels to dataset columns, or replace variable names within column values.",

    cases: [

      // Retrieve variable labels

      {
        title: "Retrieve a single variable label",
        description: "Get the label for one variable.",

        r: `use_dictionary("moca", dic)`,

        sas: `%use_dictionary(moca, dic, out = variable_label);

%put &variable_label.;`
      },

      {
        title: "Retrieve a label within a Common Code and dataset",
        description: "Resolve a variable name using its Common Code and dataset context.",
        r: `use_dictionary("patno", dic,
  common_code = "Common 1", dataset = "baseline")`,
        sas: `%use_dictionary(patno, dic,
  common_code = "Common 1", dataset = "baseline", out = variable_label);

%put &variable_label.;`
      },
      {
        title: "Retrieve multiple variable labels",
        description: "Get labels for multiple variables. R returns a vector; SAS returns labels separated by a vertical bar.",

        r: `use_dictionary(c("patno", "moca", "gen"), dic)`,

        sas: `%use_dictionary(patno moca gen, dic,
  out = variable_labels);

%put &variable_labels.;`
      },


      // Apply labels to dataset columns

      {
        title: "Label all dataset columns",
        description: "Apply dictionary labels to all columns. R replaces column names; SAS assigns variable labels without changing column names.",

        r: `labeled_data <- use_dictionary(data, dic)`,

        sas: `%use_dictionary(data, dic);`
      },

      {
        title: "Label columns using a specific Common Code and dataset",
        description: "Apply labels to baseline data using only the metadata for Common 1 / baseline.",
        r: `labeled_data <- use_dictionary(baseline, dic,
  common_code = "Common 1", dataset = "baseline")`,
        sas: `%use_dictionary(baseline, dic,
  common_code = "Common 1", dataset = "baseline");`
      },
      {
        title: "Label selected dataset columns",
        description: "Apply dictionary labels only to the specified columns.",

        r: `labeled_data <- use_dictionary(data, dic,
  variables = c("moca", "gen"))`,

        sas: `%use_dictionary(data, dic,
  variables = moca gen);`
      },


      // Replace variable names within column values

      {
        title: "Replace variable names within a single column",
        description: "Replace variable names stored as values in one column with their dictionary labels.",

        r: `table1 <- use_dictionary(table1, dic,
  columns = "Characteristics")`,

        sas: `%use_dictionary(table1, dic,
  columns = Characteristics);`
      },

      {
        title: "Replace variable names within multiple columns",
        description: "Replace variable names stored as values in multiple columns with their dictionary labels.",

        r: `figure2_data <- use_dictionary(figure2_data, dic,
  columns = c("Var1", "Var2"))`,

        sas: `%use_dictionary(figure2_data, dic,
  columns = Var1 Var2);`
      },

      {
        title: "Replace only selected variable names",
        description: "Replace only the specified variable names within a column, leaving all other values unchanged.",

        r: `table1 <- use_dictionary(table1, dic,
  columns = "Characteristics",
  variables = c("moca", "gen"))`,

        sas: `%use_dictionary(table1, dic,
  columns = Characteristics,
  variables = moca gen);`
      },


      // Handle missing or conflicting labels

      {
        title: "Handle missing or conflicting labels",
        description: "If a variable has no label or has multiple different labels in the dictionary, its original name is retained and a warning is displayed.",

        r: `use_dictionary(c("age", "unknown_variable"), dic)`,

        sas: `%use_dictionary(age unknown_variable, dic,
  out = variable_labels);

%put &variable_labels.;`
      },

      {
        title: "Suppress warnings",
        description: "Retain original variable names when labels are missing or conflicting, without displaying warnings.",

        r: `use_dictionary(c("age", "unknown_variable"), dic,
  warn = FALSE)`,

        sas: `%use_dictionary(age unknown_variable, dic,
  warn = FALSE,
  out = variable_labels);

%put &variable_labels.;`
      }

    ]
  }

];


// ==========================================================
// ICONS
// ==========================================================

const copyIcon = `
  <svg width="15" height="15"
       viewBox="0 0 24 24"
       fill="none"
       stroke="currentColor"
       stroke-width="1.7"
       aria-hidden="true">

    <rect x="8" y="8"
          width="12" height="13"
          rx="2"/>

    <path d="M16 8V5a2 2 0 0 0-2-2H5
             a2 2 0 0 0-2 2v10
             a2 2 0 0 0 2 2h3"/>

  </svg>
`;

const chevronIcon = `
  <svg class="chevron"
       viewBox="0 0 24 24"
       fill="none"
       stroke="currentColor"
       stroke-width="1.8"
       stroke-linecap="round"
       stroke-linejoin="round"
       aria-hidden="true">

    <path d="m6 9 6 6 6-6"/>

  </svg>
`;


// ==========================================================
// CREATE CODE PANEL
// ==========================================================

function createCodePanel(language, code) {

  const panel = document.createElement("div");
  panel.className = "code-panel";

  const header = document.createElement("div");
  header.className = "code-header";

  const languageLabel = document.createElement("span");
  languageLabel.textContent = language;

  header.appendChild(languageLabel);
  panel.appendChild(header);


  // No equivalent example

  if (code === null) {

    const message = document.createElement("p");
    message.className = "not-applicable";

    message.textContent =
      "No direct equivalent in the current SAS macro.";

    panel.appendChild(message);

    return panel;

  }


  // Copy button

  const copyButton = document.createElement("button");

  copyButton.type = "button";
  copyButton.className = "copy-button";

  copyButton.setAttribute(
    "aria-label", `Copy ${language} code`
  );

  copyButton.innerHTML = copyIcon + "<span>Copy</span>";

  header.appendChild(copyButton);


  // Code content

  const pre = document.createElement("pre");
  const codeElement = document.createElement("code");

  codeElement.textContent = code;

  pre.appendChild(codeElement);
  panel.appendChild(pre);


  // Copy functionality

  copyButton.addEventListener("click", async () => {

    const label = copyButton.querySelector("span");

    try {

      if (!navigator.clipboard) {
        throw new Error("Clipboard unavailable");
      }

      await navigator.clipboard.writeText(code);

      label.textContent = "Copied!";

    } catch (error) {

      const field = document.createElement("textarea");

      field.value = code;
      field.style.position = "fixed";
      field.style.opacity = "0";

      document.body.appendChild(field);

      field.select();

      try {

        const success = document.execCommand("copy");

        label.textContent = success
          ? "Copied!"
          : "Select code";

      } catch (error) {

        label.textContent = "Select code";

      } finally {

        field.remove();

      }

    }

    setTimeout(() => {
      label.textContent = "Copy";
    }, 1600);

  });

  return panel;

}


// ==========================================================
// CREATE EXAMPLE CASE
// ==========================================================

function createExampleCase(example) {

  const article = document.createElement("article");
  article.className = "example-case";

  const title = document.createElement("h3");
  title.textContent = example.title;

  const description = document.createElement("p");
  description.className = "case-description";
  description.textContent = example.description;

  const codePair = document.createElement("div");
  codePair.className = "code-pair";

  codePair.appendChild(
    createCodePanel("R", example.r)
  );

  codePair.appendChild(
    createCodePanel("SAS", example.sas)
  );

  article.appendChild(title);
  article.appendChild(description);
  article.appendChild(codePair);

  return article;

}


// ==========================================================
// CREATE COLLAPSIBLE FUNCTION SECTION
// ==========================================================

function createFunctionSection(group, index) {

  const section = document.createElement("details");

  section.className = "example-section";
  section.id = group.name;

  section.open = false;


  // Collapsible header

  const summary = document.createElement("summary");
  summary.className = "function-summary";

  const functionInfo = document.createElement("div");
  functionInfo.className = "function-info";

  const functionName = document.createElement("h2");
  functionName.textContent = group.name;

  const description = document.createElement("p");
  description.textContent = group.description;

  functionInfo.appendChild(functionName);
  functionInfo.appendChild(description);

  summary.appendChild(functionInfo);

  summary.insertAdjacentHTML(
    "beforeend", chevronIcon
  );


  // Example content

  const cases = document.createElement("div");
  cases.className = "cases";

  group.cases.forEach(example => {

    cases.appendChild(
      createExampleCase(example)
    );

  });

  section.appendChild(summary);
  section.appendChild(cases);

  return section;

}


// ==========================================================
// RENDER ALL EXAMPLES
// ==========================================================

const container = document.getElementById(
  "examples-container"
);

examples.forEach((group, index) => {

  container.appendChild(
    createFunctionSection(group, index)
  );

});
