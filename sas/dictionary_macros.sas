
/*=========================================================================================================
    Program: dictionary.sas

    Public macros:
        1. get_dictionary()
        2. update_dictionary()
        3. use_dictionary()

    Internal macros:
        1. _dictionary_list()
        2. _dictionary_contains()
        3. _dictionary_validate()
        4. _dictionary_lookup()

    Purpose:
        Load, update, and apply a centralized variable dictionary.

    Dependencies:
        SAS 9.4
        SAS XLSX engine
        PROC HTTP for remote dictionaries

    Project-independent implementation
=========================================================================================================*/


/*=========================================================================================================
                                Internal Macro - _dictionary_list()
=========================================================================================================*/

%macro _dictionary_list(value, out, split_spaces=FALSE);

    %local _dl_text _dl_n _dl_i _dl_item _dl_result
           _dl_delimiter _dl_length;

    %let _dl_result=;
    %let _dl_text=%superq(value);

    %if %length(%superq(_dl_text))>0 %then %do;

        %let _dl_text=%qsysfunc(strip(%superq(_dl_text)));
        %let _dl_length=%length(%superq(_dl_text));

        /* Remove surrounding parentheses */
        %if &_dl_length.>=2 %then %do;

            %if %qsubstr(%superq(_dl_text),1,1)=%str(%() and
                %qsubstr(%superq(_dl_text),&_dl_length.,1)=%str(%)) %then %do;

                %if &_dl_length.=2 %then
                    %let _dl_text=;
                %else
                    %let _dl_text=%qsubstr(%superq(_dl_text),2,
                        %eval(&_dl_length.-2));

            %end;

        %end;

        %if %length(%superq(_dl_text))>0 %then %do;

            /* Remove outer quotes from legacy list inputs */
            %if %sysfunc(countw(%superq(_dl_text),%str(,),q))=1 %then
                %let _dl_text=%qsysfunc(dequote(%superq(_dl_text)));

            /* Select delimiters according to argument type */
            %if %upcase(&split_spaces.)=TRUE %then
                %let _dl_delimiter=%str( ,);
            %else
                %let _dl_delimiter=%str(,);

            /* Normalize individual list items */
            %if %length(%superq(_dl_text))>0 %then %do;

                %let _dl_n=%sysfunc(countw(
                    %superq(_dl_text),%superq(_dl_delimiter),q));

                %do _dl_i=1 %to &_dl_n.;

                    %let _dl_item=%qsysfunc(strip(
                        %qscan(%superq(_dl_text),&_dl_i.,
                               %superq(_dl_delimiter),q)));

                    %let _dl_item=%qsysfunc(dequote(%superq(_dl_item)));

                    /* Combine items without accumulating macro quoting */
                    %if &_dl_i.=1 %then
                        %let _dl_result=%superq(_dl_item);
                    %else
                        %let _dl_result=%qsysfunc(catx(
                            %str(|),%superq(_dl_result),%superq(_dl_item)));

                %end;

            %end;

        %end;

    %end;

    %let &out.=%superq(_dl_result);

%mend _dictionary_list;


/*=========================================================================================================
                            Internal Macro - _dictionary_contains()
=========================================================================================================*/

%macro _dictionary_contains(list, value);

    %if %length(%superq(list))=0 %then %do;
        0
    %end;
    %else %if %length(%superq(value))=0 %then %do;
        0
    %end;
    %else %do;
        %sysfunc(findw(%superq(list),%superq(value),%str(|),it))
    %end;

%mend _dictionary_contains;


/*=========================================================================================================
                            Internal Macro - _dictionary_validate()
=========================================================================================================*/

%macro _dictionary_validate(dict, full=FALSE);

    %local _dv_id _dv_rc _dv_columns _dv_i
           _dv_col _dv_pos _dv_valid;

    %let _dv_valid=1;

    %if %upcase(&full.)=TRUE %then
        %let _dv_columns=variable_id common_code dataset variable
                         label type values description;
    %else
        %let _dv_columns=common_code dataset variable label;

    %let _dv_id=%sysfunc(open(%unquote(%superq(dict)),i));

    %if &_dv_id.=0 %then %do;

        %put ERROR: Unable to open dictionary %superq(dict).;
        0

    %end;
    %else %do;

        %do _dv_i=1 %to %sysfunc(countw(&_dv_columns.));

            %let _dv_col=%scan(&_dv_columns.,&_dv_i.);
            %let _dv_pos=%sysfunc(varnum(&_dv_id.,&_dv_col.));

            %if &_dv_pos.=0 %then %do;

                %put ERROR: Missing dictionary column &_dv_col..;
                %let _dv_valid=0;

            %end;
            %else %if %sysfunc(vartype(&_dv_id.,&_dv_pos.)) ne C %then %do;

                %put ERROR: Dictionary column &_dv_col. must be character.;
                %let _dv_valid=0;

            %end;

        %end;

        %let _dv_rc=%sysfunc(close(&_dv_id.));

        &_dv_valid.

    %end;

%mend _dictionary_validate;


/*=========================================================================================================
                            Internal Macro - _dictionary_lookup()

    Status:
         1 = Unique label found
         0 = No label found
         2 = Conflicting labels
        -1 = Dictionary access error
=========================================================================================================*/

%macro _dictionary_lookup(dict, variable, result_var, status_var,
                          cc_list=, ds_list=,
                          has_cc=0, has_ds=0);

    %local _dk_id _dk_rc _dk_vpos _dk_lpos
           _dk_cpos _dk_dpos _dk_var _dk_label
           _dk_cc _dk_ds _dk_found _dk_first
           _dk_match;

    %let &result_var.=%superq(variable);
    %let &status_var.=0;
    %let _dk_found=0;
    %let _dk_first=;

    %let _dk_id=%sysfunc(open(%unquote(%superq(dict)),i));

    %if &_dk_id.=0 %then %do;

        %let &status_var.=-1;
        %return;

    %end;

    %let _dk_vpos=%sysfunc(varnum(&_dk_id.,variable));
    %let _dk_lpos=%sysfunc(varnum(&_dk_id.,label));
    %let _dk_cpos=%sysfunc(varnum(&_dk_id.,common_code));
    %let _dk_dpos=%sysfunc(varnum(&_dk_id.,dataset));

    %if &_dk_vpos.=0 or &_dk_lpos.=0 or
        &_dk_cpos.=0 or &_dk_dpos.=0 %then %do;

        %let _dk_rc=%sysfunc(close(&_dk_id.));
        %let &status_var.=-1;
        %return;

    %end;

    /* Read dictionary without generating SAS statements */
    %let _dk_rc=%sysfunc(fetch(&_dk_id.));

    %do %while(&_dk_rc.=0);

        %let _dk_var=%qsysfunc(strip(
            %qsysfunc(getvarc(&_dk_id.,&_dk_vpos.))));

        %let _dk_match=0;

        %if %length(%superq(_dk_var))>0 and
            %length(%superq(variable))>0 %then %do;

            %if %qupcase(%superq(_dk_var))=
                %qupcase(%superq(variable)) %then
                %let _dk_match=1;

        %end;

        /* Apply common code filter */
        %if &_dk_match.=1 and &has_cc.=1 %then %do;

            %let _dk_cc=%qsysfunc(strip(
                %qsysfunc(getvarc(&_dk_id.,&_dk_cpos.))));

            %if %length(%superq(cc_list))=0 %then %do;

                %if %length(%superq(_dk_cc))>0 %then
                    %let _dk_match=0;

            %end;
            %else %if %_dictionary_contains(
                %superq(cc_list),%superq(_dk_cc))=0 %then
                %let _dk_match=0;

        %end;

        /* Apply dataset filter */
        %if &_dk_match.=1 and &has_ds.=1 %then %do;

            %let _dk_ds=%qsysfunc(strip(
                %qsysfunc(getvarc(&_dk_id.,&_dk_dpos.))));

            %if %length(%superq(ds_list))=0 %then %do;

                %if %length(%superq(_dk_ds))>0 %then
                    %let _dk_match=0;

            %end;
            %else %if %_dictionary_contains(
                %superq(ds_list),%superq(_dk_ds))=0 %then
                %let _dk_match=0;

        %end;

        /* Identify unique and conflicting labels */
        %if &_dk_match.=1 %then %do;

            %let _dk_label=%qsysfunc(strip(
                %qsysfunc(getvarc(&_dk_id.,&_dk_lpos.))));

            %if %length(%superq(_dk_label))>0 %then %do;

                %if &_dk_found.=0 %then %do;

                    %let _dk_first=%superq(_dk_label);
                    %let _dk_found=1;

                %end;
                %else %if %superq(_dk_label) ne
                    %superq(_dk_first) %then
                    %let _dk_found=2;

            %end;

        %end;

        %let _dk_rc=%sysfunc(fetch(&_dk_id.));

    %end;

    %let _dk_rc=%sysfunc(close(&_dk_id.));

    %if &_dk_found.=1 %then
        %let &result_var.=%superq(_dk_first);

    %let &status_var.=&_dk_found.;

%mend _dictionary_lookup;


/*=========================================================================================================
                                    Macro - get_dictionary()

    Purpose:
        Load a master dictionary from a local Excel file or URL.

    Parameters:
        path        Local Excel file or URL
        sheets      Optional worksheet names
        common_code Optional common code filter
        dataset     Optional dataset filter
        out         Output SAS dataset

    Output:
        SAS dictionary dataset containing all eight dictionary fields.
=========================================================================================================*/

%macro get_dictionary(
    path=https://raw.githubusercontent.com/UI-CTSDMC/Data-Dictionary/main/docs/master_data_dictionary.xlsx,
    sheets=,
    common_code=,
    dataset=,
    out=dic);

    %local file_path sheet_list cc_list ds_list
           n i j sheet col dsid rc error is_url
           required_columns duplicate_ids duplicate_keys
           missing_ids has_cc has_ds uid libref fileref
           temp_data temp_keys;

    %let error=0;
    %let is_url=0;
    %let sheet_list=;
    %let cc_list=;
    %let ds_list=;
    %let has_cc=0;
    %let has_ds=0;

    %let uid=%sysfunc(compress(%sysfunc(uuidgen()),-));
    %let uid=%substr(&uid.,1,7);

    %let libref=d&uid.;
    %let fileref=f&uid.;
    %let temp_data=_gd_&uid.;
    %let temp_keys=_gk_&uid.;

    %let required_columns=variable_id common_code dataset variable
                          label type values description;

    %let file_path=%qsysfunc(dequote(%superq(path)));

    %if %length(%superq(file_path))=0 %then %do;

        %put ERROR: A dictionary path must be provided.;
        %return;

    %end;

    %if %length(%superq(out))=0 %then %do;

        %put ERROR: An output dataset must be provided.;
        %return;

    %end;

    %if %length(%superq(common_code))>0 %then %let has_cc=1;
    %if %length(%superq(dataset))>0 %then %let has_ds=1;

    %_dictionary_list(%superq(common_code),cc_list);
    %_dictionary_list(%superq(dataset),ds_list);

    /* Download remote dictionary */
    %if %index(%qupcase(%superq(file_path)),HTTPS://)=1 or
        %index(%qupcase(%superq(file_path)),HTTP://)=1 %then %do;

        %let is_url=1;

        %let file_path=%sysfunc(pathname(work))/dictionary_&uid..xlsx;

        filename &fileref. "&file_path.";

        proc http
            url="%unquote(%qsysfunc(dequote(%superq(path))))"
            method="GET"
            out=&fileref.;
        run;

        %if not %symexist(SYS_PROCHTTP_STATUS_CODE) %then %do;

            %put ERROR: Unable to download the dictionary.;
            %goto cleanup;

        %end;

        %if &SYS_PROCHTTP_STATUS_CODE. ne 200 %then %do;

            %put ERROR: Dictionary download failed.;
            %goto cleanup;

        %end;

        filename &fileref. clear;

    %end;

    /* Validate local file */
    %if not %sysfunc(fileexist(%unquote(%superq(file_path)))) %then %do;

        %put ERROR: Dictionary file does not exist.;
        %goto cleanup;

    %end;

    libname &libref. xlsx "%unquote(%superq(file_path))"
        access=readonly;

    %if %sysfunc(libref(&libref.)) ne 0 %then %do;

        %put ERROR: Unable to open the Excel dictionary.;
        %goto cleanup;

    %end;

    /* Identify worksheets */
    %if %length(%superq(sheets))=0 %then %do;

        proc sql noprint;

            select memname into :sheet_list separated by '|'
            from dictionary.tables
            where libname="%upcase(&libref.)"
              and memtype="DATA";

        quit;

    %end;
    %else %do;

        %_dictionary_list(%superq(sheets),sheet_list);

    %end;

    %if %length(%superq(sheet_list))=0 %then %do;

        %put ERROR: No worksheets were found or selected.;
        %goto cleanup;

    %end;

    %let n=%sysfunc(countw(%superq(sheet_list),%str(|)));

    /* Validate worksheet structures */
    %do i=1 %to &n.;

        %let sheet=%qsysfunc(strip(
            %qscan(%superq(sheet_list),&i.,%str(|))));

        %let dsid=%sysfunc(open(
            &libref.."%unquote(&sheet.)"n,i));

        %if &dsid.=0 %then %do;

            %put ERROR: Unable to open worksheet %superq(sheet).;
            %goto cleanup;

        %end;

        %do j=1 %to 8;

            %let col=%scan(&required_columns.,&j.);
            %let rc=%sysfunc(varnum(&dsid.,&col.));

            %if &rc.=0 %then %do;

                %put ERROR: Missing column &col. in worksheet &sheet..;
                %let error=1;

            %end;
            %else %if %sysfunc(vartype(&dsid.,&rc.)) ne C %then %do;

                %put ERROR: Column &col. in worksheet &sheet. must be character.;
                %let error=1;

            %end;

        %end;

        %let rc=%sysfunc(close(&dsid.));

        %if &error.=1 %then %goto cleanup;

    %end;

    /* Combine selected worksheets */
    data work.&temp_data.;

        length variable_id $36 common_code $256 dataset $256
               variable $32 label $256 type $16
               values description $32767;

        set
            %do i=1 %to &n.;

                %let sheet=%qsysfunc(strip(
                    %qscan(%superq(sheet_list),&i.,%str(|))));

                &libref.."%unquote(&sheet.)"n(keep=&required_columns.)

            %end;
        ;

        if not missing(variable);

        keep &required_columns.;

    run;

    %if &syserr.>4 %then %goto cleanup;

    /* Validate master dictionary identifiers and keys */
    proc sql noprint;

        select count(*)-count(distinct variable_id),
               coalesce(sum(missing(variable_id)),0)
        into :duplicate_ids trimmed,
             :missing_ids trimmed
        from work.&temp_data.;

        create table work.&temp_keys. as

        select lowcase(strip(common_code)) as cc,
               lowcase(strip(dataset)) as ds,
               lowcase(strip(variable)) as var,
               count(*) as n

        from work.&temp_data.

        group by calculated cc, calculated ds, calculated var
        having count(*)>1;

        select count(*) into :duplicate_keys trimmed
        from work.&temp_keys.;

    quit;

    %if &sqlrc. ne 0 %then %goto cleanup;

    %if &duplicate_ids.>0 or &missing_ids.>0 %then %do;

        %put ERROR: Missing or duplicated variable IDs.;
        %goto cleanup;

    %end;

    %if &duplicate_keys.>0 %then %do;

        %put ERROR: Duplicated common code, dataset and variable combinations.;
        %goto cleanup;

    %end;

    /* Apply optional filters */
    data &out.;

        set work.&temp_data.;

        %if &has_cc.=1 %then %do;

            if missing(symget("cc_list")) then do;

                if not missing(common_code) then delete;

            end;
            else if findw(symget("cc_list"),
                          strip(common_code),"|","it")=0 then delete;

        %end;

        %if &has_ds.=1 %then %do;

            if missing(symget("ds_list")) then do;

                if not missing(dataset) then delete;

            end;
            else if findw(symget("ds_list"),
                          strip(dataset),"|","it")=0 then delete;

        %end;

    run;

    /* Release temporary resources */
    %cleanup:

    %if %sysfunc(libref(&libref.))=0 %then %do;

        libname &libref. clear;

    %end;

    proc datasets library=work nolist nowarn;

        delete &temp_data. &temp_keys.;

    quit;

    %if &is_url.=1 %then %do;

        filename &fileref. "&file_path.";

        %if %sysfunc(fexist(&fileref.)) %then
            %let rc=%sysfunc(fdelete(&fileref.));

        filename &fileref. clear;

    %end;

%mend get_dictionary;


/*=========================================================================================================
                                    Macro - update_dictionary()

    Purpose:
        Update labels or add locally derived variables.

    Parameters:
        First argument: Dictionary dataset
        Additional arguments: variable="Label"
        common_code: Optional single common code
        dataset: Optional single dataset

    Behavior:
        Existing records retain their identifiers and metadata.
        New local variables receive missing master identifiers.
        The master Excel file is not modified.
=========================================================================================================*/

%macro update_dictionary / parmbuff;

    %local dict args n error duplicate_names
           common_code dataset has_cc has_ds
           uid updates updated new_records
           dsid rc label_length label_pos
           i nvars v name_literal;

    %let error=0;
    %let has_cc=0;
    %let has_ds=0;
    %let common_code=;
    %let dataset=;

    %let uid=%sysfunc(compress(%sysfunc(uuidgen()),-));
    %let uid=%substr(&uid.,1,12);

    %let updates=_uu_&uid.;
    %let updated=_ud_&uid.;
    %let new_records=_un_&uid.;

    /* Extract macro arguments */
    %if %length(%superq(syspbuff))<=2 %then %do;

        %put ERROR: A dictionary must be provided.;
        %return;

    %end;

    %let args=%qsubstr(%superq(syspbuff),2,
                      %eval(%length(%superq(syspbuff))-2));

    %let dict=%qsysfunc(dequote(%qsysfunc(strip(
        %qscan(%superq(args),1,%str(,),q)))));

    %if %_dictionary_validate(%superq(dict),full=TRUE)=0 %then
        %return;

    %let n=%sysfunc(countw(%superq(args),%str(,),qm));

    %if &n.<=1 %then %return;

    /* Read original dictionary metadata */
    %let dsid=%sysfunc(open(%unquote(%superq(dict)),i));

    %if &dsid.=0 %then %return;

    %let label_pos=%sysfunc(varnum(&dsid.,label));
    %let label_length=%sysfunc(max(
        256,%sysfunc(varlen(&dsid.,&label_pos.))));

    %let nvars=%sysfunc(attrn(&dsid.,nvars));

    %let rc=%sysfunc(close(&dsid.));

    /* Parse label updates and optional filters */
    data work.&updates.;

        length variable $32 label $256
               entry raw_variable raw_label $32767;

        do i=2 to &n.;

            entry=strip(scan(symget("args"),i,",","qm"));
            pos=index(entry,"=");

            if pos<=1 then do;

                put "ERROR: Provide variable=label pairs.";
                call symputx("error",1,"L");
                continue;

            end;

            raw_variable=strip(substr(entry,1,pos-1));
            raw_label=strip(substr(entry,pos+1));

            if lengthn(raw_label)<2 or
               char(raw_label,1) not in ("'",'"') or
               char(raw_label,1) ne
               char(raw_label,lengthn(raw_label)) then do;

                put "ERROR: Labels and filters must be quoted strings.";
                call symputx("error",1,"L");
                continue;

            end;

            raw_label=dequote(raw_label);

            /* Extract common code filter */
            if lowcase(raw_variable)="common_code" then do;

                if symget("has_cc")="1" or
                   lengthn(raw_label)>256 then do;

                    put "ERROR: Invalid or repeated common_code filter.";
                    call symputx("error",1,"L");

                end;
                else do;

                    call symputx("common_code",raw_label,"L");
                    call symputx("has_cc",1,"L");

                end;

                continue;

            end;

            /* Extract dataset filter */
            if lowcase(raw_variable)="dataset" then do;

                if symget("has_ds")="1" or
                   lengthn(raw_label)>256 then do;

                    put "ERROR: Invalid or repeated dataset filter.";
                    call symputx("error",1,"L");

                end;
                else do;

                    call symputx("dataset",raw_label,"L");
                    call symputx("has_ds",1,"L");

                end;

                continue;

            end;

            /* Validate variable names and labels */
            if missing(raw_variable) or
               lengthn(raw_variable)>32 then do;

                put "ERROR: Invalid variable name.";
                call symputx("error",1,"L");
                continue;

            end;

            if missing(raw_label) or
               lengthn(raw_label)>256 then do;

                put "ERROR: Labels must contain 1 to 256 characters.";
                call symputx("error",1,"L");
                continue;

            end;

            variable=raw_variable;
            label=raw_label;

            output;

        end;

        keep variable label;

    run;

    %if &syserr.>4 or &error.=1 %then %goto cleanup;

    /* Check duplicate update requests */
    proc sql noprint;

        select count(*)-count(distinct lowcase(variable))
        into :duplicate_names trimmed
        from work.&updates.;

    quit;

    %if &sqlrc. ne 0 %then %goto cleanup;

    %if &duplicate_names.>0 %then %do;

        %put ERROR: Provide unique variable names for all labels.;
        %goto cleanup;

    %end;

    /* Read original column order */
    %let dsid=%sysfunc(open(%unquote(%superq(dict)),i));

    %if &dsid.=0 %then %goto cleanup;

    /* Update existing records while preserving column order */
    data work.&updated.;

        retain
            %do i=1 %to &nvars.;

                %let v=%qsysfunc(varname(&dsid.,&i.));
                %let name_literal=%qsysfunc(nliteral(%superq(v)));

                %unquote(%superq(name_literal))

            %end;
        ;

        %let rc=%sysfunc(close(&dsid.));

        length label $&label_length.;

        set &dict.;

        length _du_variable_&uid. $32
               _du_label_&uid. $256;

        _du_match_&uid.=1;

        %if &has_cc.=1 %then %do;

            if lowcase(strip(common_code)) ne
               lowcase(strip(symget("common_code"))) then
                _du_match_&uid.=0;

        %end;

        %if &has_ds.=1 %then %do;

            if lowcase(strip(dataset)) ne
               lowcase(strip(symget("dataset"))) then
                _du_match_&uid.=0;

        %end;

        if _du_match_&uid.=1 then do;

            do _du_i_&uid.=1 to _du_n_&uid.;

                set work.&updates.
                    (rename=(variable=_du_variable_&uid.
                             label=_du_label_&uid.))
                    point=_du_i_&uid. nobs=_du_n_&uid.;

                if lowcase(strip(variable))=
                   lowcase(strip(_du_variable_&uid.)) then do;

                    label=_du_label_&uid.;
                    leave;

                end;

            end;

        end;

        drop _du_variable_&uid.
             _du_label_&uid.
             _du_match_&uid.
             _du_i_&uid.;

    run;

    %if &syserr.>4 %then %goto cleanup;

    /* Identify new local variables */
    proc sql noprint;

        create table work.&new_records. as

        select b.variable, b.label
        from work.&updates. as b

        where not exists (

            select *
            from &dict. as a

            where lowcase(strip(a.variable))=
                  lowcase(strip(b.variable))

            %if &has_cc.=1 %then %do;

                and lowcase(strip(a.common_code))=
                    lowcase(strip(symget("common_code")))

            %end;

            %if &has_ds.=1 %then %do;

                and lowcase(strip(a.dataset))=
                    lowcase(strip(symget("dataset")))

            %end;

        );

    quit;

    %if &sqlrc. ne 0 %then %goto cleanup;

    /* Create local records using the dictionary structure */
    data work.&new_records.;

        if 0 then set work.&updated.;

        set work.&new_records.;

        variable_id="";
        common_code=symget("common_code");
        dataset=symget("dataset");
        type="";
        values="";
        description="";

    run;

    %if &syserr.>4 %then %goto cleanup;

    /* Replace local dictionary after successful processing */
    data &dict.;

        set work.&updated. work.&new_records.;

    run;

    /* Release temporary resources */
    %cleanup:

    proc datasets library=work nolist nowarn;

        delete &updates. &updated. &new_records.;

    quit;

%mend update_dictionary;


/*=========================================================================================================
                                    Macro - use_dictionary()

    Purpose:
        Retrieve labels, assign SAS variable labels, or replace
        variable names stored within character columns.

    Parameters:
        data        Dataset name or quoted variable name(s)
        dict        Dictionary dataset
        columns     Character columns for value replacement
        variables   Optional restriction on variable names
        warn        TRUE or FALSE
        common_code Optional common code filter
        dataset     Optional dataset filter
        out         Optional output macro variable

    Modes:
        1. Text retrieval: inline or output macro variable
        2. Dataset variable labels: metadata only
        3. Character-column value replacement

    Missing or conflicting labels:
        Original names or values are retained.
=========================================================================================================*/

%macro use_dictionary(data, dict, columns=, variables=,
                      warn=TRUE, common_code=, dataset=, out=);

    %local _ud_data_value _ud_data_list _ud_column_list
           _ud_variable_list _ud_cc_list _ud_ds_list
           _ud_has_cc _ud_has_ds _ud_warn
           _ud_mode _ud_result _ud_resolved _ud_status
           _ud_v _ud_i _ud_j _ud_n _ud_dsid _ud_rc
           _ud_nvars _ud_col _ud_col_length
           _ud_selected _ud_uid _ud_lookup _ud_temp_data
           _ud_key_var _ud_label_var _ud_count_var
           _ud_index_var _ud_rc_var _ud_array_name
           _ud_hash_name _ud_name_literal
           _ud_first_char _ud_data_lib _ud_data_member
           _ud_max_label_length _ud_label_pos _ud_target
           _ud_seen_columns _ud_label_count
           _ud_labels _ud_lengths _ud_label_ref;

    %let _ud_data_list=;
    %let _ud_column_list=;
    %let _ud_variable_list=;
    %let _ud_cc_list=;
    %let _ud_ds_list=;
    %let _ud_seen_columns=;
    %let _ud_result=;
    %let _ud_has_cc=0;
    %let _ud_has_ds=0;
    %let _ud_label_count=0;

    /* Validate warning option */
    %let _ud_warn=%qupcase(%qsysfunc(dequote(%superq(warn))));

    %if %superq(_ud_warn) ne TRUE and
        %superq(_ud_warn) ne FALSE %then %do;

        %put ERROR: warn must be TRUE or FALSE.;
        %return;

    %end;

    %if %_dictionary_validate(%superq(dict))=0 %then
        %return;

    %if %length(%superq(data))=0 %then %do;

        %put ERROR: A dataset or variable name must be provided.;
        %return;

    %end;

    %if %length(%superq(common_code))>0 %then
        %let _ud_has_cc=1;

    %if %length(%superq(dataset))>0 %then
        %let _ud_has_ds=1;

    /* Normalize optional arguments */
    %_dictionary_list(%superq(columns),
        _ud_column_list,split_spaces=TRUE);

    %_dictionary_list(%superq(variables),
        _ud_variable_list,split_spaces=TRUE);

    %_dictionary_list(%superq(common_code),_ud_cc_list);
    %_dictionary_list(%superq(dataset),_ud_ds_list);

    %let _ud_data_value=%qsysfunc(dequote(%superq(data)));
    %let _ud_first_char=%qsubstr(%superq(data),1,1);

    /* Determine operation mode */
    %let _ud_mode=DATASET;

    %if %length(%superq(out))>0 %then
        %let _ud_mode=TEXT;
    %else %if %superq(_ud_first_char)=%str(%") or
              %superq(_ud_first_char)=%str(%') or
              %superq(_ud_first_char)=%str(%() %then
        %let _ud_mode=TEXT;


    /*=====================================================================================================
                         Mode 1 - Return labels as text or macro variables
    =====================================================================================================*/

    %if &_ud_mode.=TEXT %then %do;

        %if %length(%superq(_ud_column_list))>0 %then %do;

            %put ERROR: columns is not applicable to text inputs.;
            %return;

        %end;

        /* Validate output macro variable */
        %if %length(%superq(out))>0 %then %do;

            %if not %sysfunc(nvalid(%superq(out),V7)) %then %do;

                %put ERROR: Invalid output macro variable name.;
                %return;

            %end;

            %if %index(%qupcase(%superq(out)),_UD_)=1 or
                %qupcase(%superq(out))=DATA or
                %qupcase(%superq(out))=DICT or
                %qupcase(%superq(out))=COLUMNS or
                %qupcase(%superq(out))=VARIABLES or
                %qupcase(%superq(out))=WARN or
                %qupcase(%superq(out))=COMMON_CODE or
                %qupcase(%superq(out))=DATASET or
                %qupcase(%superq(out))=OUT %then %do;

                %put ERROR: Output name conflicts with an internal macro variable.;
                %return;

            %end;

        %end;

        %_dictionary_list(%superq(data),
            _ud_data_list,split_spaces=TRUE);

        %if %length(%superq(_ud_data_list))=0 %then %do;

            %if %length(%superq(out))>0 %then %do;

                %if not %symexist(&out.) %then %global &out.;

                %let &out.=;

            %end;

            %return;

        %end;

        %let _ud_n=%sysfunc(countw(
            %superq(_ud_data_list),%str(|)));

        /* Retrieve labels in the original input order */
        %do _ud_i=1 %to &_ud_n.;

            %let _ud_v=%qscan(
                %superq(_ud_data_list),&_ud_i.,%str(|));

            %let _ud_resolved=%superq(_ud_v);
            %let _ud_status=0;
            %let _ud_selected=1;

            %if %length(%superq(_ud_variable_list))>0 %then %do;

                %if %_dictionary_contains(
                    %superq(_ud_variable_list),
                    %superq(_ud_v))=0 %then
                    %let _ud_selected=0;

            %end;

            %if &_ud_selected.=1 %then %do;

                %_dictionary_lookup(
                    %superq(dict),%superq(_ud_v),
                    _ud_resolved,_ud_status,
                    cc_list=%superq(_ud_cc_list),
                    ds_list=%superq(_ud_ds_list),
                    has_cc=&_ud_has_cc.,
                    has_ds=&_ud_has_ds.);

                %if &_ud_status.=-1 %then %do;

                    %put ERROR: Dictionary lookup failed.;
                    %return;

                %end;

                %if &_ud_warn.=TRUE %then %do;

                    %if &_ud_status.=0 %then
                        %put WARNING: No label found for %superq(_ud_v).;

                    %else %if &_ud_status.=2 %then
                        %put WARNING: Multiple labels found for %superq(_ud_v).;

                %end;

            %end;

            /* Store each result independently */
            %local _ud_text_&_ud_i.;

            %let _ud_text_&_ud_i.=%superq(_ud_resolved);

        %end;

		/* Assemble results without recursive macro quoting */
		%let _ud_result=;

		%do _ud_i=1 %to &_ud_n.;

		    %if &_ud_i.=1 %then
		        %let _ud_result=%unquote(%superq(_ud_text_&_ud_i.));

		    %else
		        %let _ud_result=%unquote(%superq(_ud_result))%str( | )%unquote(%superq(_ud_text_&_ud_i.));

		%end;

        /* Return through a macro variable */
        %if %length(%superq(out))>0 %then %do;

            %if not %symexist(&out.) %then %global &out.;

            %let &out.=%superq(_ud_result);

        %end;

        /* Return inline without generating SAS statements */
        %else %do;

            %superq(_ud_result)

        %end;

        %return;

    %end;


    /* Validate input dataset */
    %let _ud_dsid=%sysfunc(open(
        %unquote(%superq(_ud_data_value)),i));

    %if &_ud_dsid.=0 %then %do;

        %put ERROR: Unable to open dataset %superq(_ud_data_value).;
        %return;

    %end;

    %let _ud_nvars=%sysfunc(attrn(&_ud_dsid.,nvars));

    %let _ud_data_lib=%sysfunc(attrc(&_ud_dsid.,lib));

    %let _ud_data_member=%qsysfunc(nliteral(
        %qsysfunc(attrc(&_ud_dsid.,mem))));

    %let _ud_target=&_ud_data_lib..%superq(_ud_data_member);

    /* Reject dataset options for in-place modification */
    %if %index(%superq(_ud_data_value),%str(%())>0 %then %do;

        %let _ud_rc=%sysfunc(close(&_ud_dsid.));

        %put ERROR: Dataset options are not supported for in-place modification.;
        %return;

    %end;


    /*=====================================================================================================
                            Mode 2 - Assign SAS variable labels
    =====================================================================================================*/

    %if %length(%superq(_ud_column_list))=0 %then %do;

        %do _ud_i=1 %to &_ud_nvars.;

            %let _ud_v=%qsysfunc(varname(&_ud_dsid.,&_ud_i.));
            %let _ud_selected=1;

            %if %length(%superq(_ud_variable_list))>0 %then %do;

                %if %_dictionary_contains(
                    %superq(_ud_variable_list),
                    %superq(_ud_v))=0 %then
                    %let _ud_selected=0;

            %end;

            %if &_ud_selected.=1 %then %do;

                %let _ud_resolved=%superq(_ud_v);
                %let _ud_status=0;

                %_dictionary_lookup(
                    %superq(dict),%superq(_ud_v),
                    _ud_resolved,_ud_status,
                    cc_list=%superq(_ud_cc_list),
                    ds_list=%superq(_ud_ds_list),
                    has_cc=&_ud_has_cc.,
                    has_ds=&_ud_has_ds.);

                %if &_ud_status.=-1 %then %do;

                    %let _ud_rc=%sysfunc(close(&_ud_dsid.));

                    %put ERROR: Dictionary lookup failed.;
                    %return;

                %end;

                %if &_ud_status.=1 %then %do;

                    %if %length(%superq(_ud_resolved))>256 %then %do;

                        %let _ud_rc=%sysfunc(close(&_ud_dsid.));

                        %put ERROR: SAS variable labels cannot exceed 256 bytes.;
                        %return;

                    %end;

                    /* Store each variable and label independently */
                    %let _ud_label_count=%eval(&_ud_label_count.+1);

                    %local _ud_name_&_ud_label_count.
                           _ud_label_&_ud_label_count.;

                    %let _ud_name_&_ud_label_count.=
                        %qsysfunc(nliteral(%superq(_ud_v)));

                    %let _ud_label_&_ud_label_count.=
                        %qsysfunc(quote(
                            %superq(_ud_resolved),%str(%')));

                %end;

                %else %if &_ud_warn.=TRUE %then %do;

                    %if &_ud_status.=0 %then
                        %put WARNING: No label found for %superq(_ud_v).;

                    %else %if &_ud_status.=2 %then
                        %put WARNING: Multiple labels found for %superq(_ud_v).;

                %end;

            %end;

        %end;

        %let _ud_rc=%sysfunc(close(&_ud_dsid.));

        /* Modify metadata only */
        %if &_ud_label_count.>0 %then %do;

            proc datasets library=&_ud_data_lib. nolist;

                modify %unquote(%superq(_ud_data_member));

                %do _ud_i=1 %to &_ud_label_count.;

                    label
                        %unquote(%superq(_ud_name_&_ud_i.))=
                        %unquote(%superq(_ud_label_&_ud_i.));

                %end;

            quit;

        %end;

        %return;

    %end;


    /*=====================================================================================================
                        Mode 3 - Replace values within character columns
    =====================================================================================================*/

    /* Generate unique temporary resource names */
    %let _ud_uid=%sysfunc(compress(%sysfunc(uuidgen()),-));
    %let _ud_uid=%substr(&_ud_uid.,1,12);

    %let _ud_lookup=_ul_&_ud_uid.;
    %let _ud_temp_data=_ut_&_ud_uid.;

    %let _ud_key_var=_uk_&_ud_uid.;
    %let _ud_label_var=_uv_&_ud_uid.;
    %let _ud_count_var=_un_&_ud_uid.;
    %let _ud_index_var=_ui_&_ud_uid.;
    %let _ud_rc_var=_ur_&_ud_uid.;
    %let _ud_array_name=_ua_&_ud_uid.;
    %let _ud_hash_name=_uh_&_ud_uid.;

    /* Record original column order */
    %do _ud_i=1 %to &_ud_nvars.;

        %local _ud_original_&_ud_i.;

        %let _ud_v=%qsysfunc(varname(&_ud_dsid.,&_ud_i.));

        %let _ud_original_&_ud_i.=
            %qsysfunc(nliteral(%superq(_ud_v)));

    %end;

    /* Validate selected columns before modifying data */
    %let _ud_n=%sysfunc(countw(
        %superq(_ud_column_list),%str(|)));

    %do _ud_i=1 %to &_ud_n.;

        %let _ud_col=%qscan(
            %superq(_ud_column_list),&_ud_i.,%str(|));

        %let _ud_j=%sysfunc(varnum(
            &_ud_dsid.,%unquote(%superq(_ud_col))));

        %if &_ud_j.=0 %then %do;

            %put ERROR: Column %superq(_ud_col) does not exist.;

            %let _ud_rc=%sysfunc(close(&_ud_dsid.));
            %return;

        %end;

        %if %sysfunc(vartype(&_ud_dsid.,&_ud_j.)) ne C %then %do;

            %put ERROR: Column %superq(_ud_col) must be character.;

            %let _ud_rc=%sysfunc(close(&_ud_dsid.));
            %return;

        %end;

        /* Check duplicate selected columns */
        %local _ud_position_&_ud_i.
               _ud_column_&_ud_i.
               _ud_length_&_ud_i.;

        %if &_ud_i.>1 %then %do;

            %do _ud_selected=1 %to %eval(&_ud_i.-1);

                %if &_ud_j.=&&_ud_position_&_ud_selected. %then %do;

                    %put ERROR: Duplicate selected column %superq(_ud_col).;

                    %let _ud_rc=%sysfunc(close(&_ud_dsid.));
                    %return;

                %end;

            %end;

        %end;

        %let _ud_position_&_ud_i.=&_ud_j.;

        %let _ud_column_&_ud_i.=
            %qsysfunc(nliteral(%superq(_ud_col)));

        %let _ud_length_&_ud_i.=
            %sysfunc(varlen(&_ud_dsid.,&_ud_j.));

    %end;

    %let _ud_rc=%sysfunc(close(&_ud_dsid.));

    /* Build filtered dictionary lookup */
    data work.&_ud_lookup.;

        set &dict.;

        %if &_ud_has_cc.=1 %then %do;

            if missing(symget("_ud_cc_list")) then do;

                if not missing(common_code) then delete;

            end;
            else if findw(symget("_ud_cc_list"),
                          strip(common_code),"|","it")=0 then delete;

        %end;

        %if &_ud_has_ds.=1 %then %do;

            if missing(symget("_ud_ds_list")) then do;

                if not missing(dataset) then delete;

            end;
            else if findw(symget("_ud_ds_list"),
                          strip(dataset),"|","it")=0 then delete;

        %end;

        if missing(variable) or missing(label) then delete;

        variable=lowcase(strip(variable));
        label=strip(label);

        %if %length(%superq(_ud_variable_list))>0 %then %do;

            if findw(symget("_ud_variable_list"),
                     strip(variable),"|","it")=0 then delete;

        %end;

        keep variable label;

    run;

    %if &syserr.>4 %then %goto cleanup;

    /* Determine unique labels and conflicts */
    proc sql noprint;

        create table work.&_ud_temp_data. as

        select variable as &_ud_key_var.,
               max(label) as &_ud_label_var.,
               count(distinct label) as &_ud_count_var.

        from work.&_ud_lookup.

        group by variable;

        select coalesce(max(lengthn(&_ud_label_var.)),0)
        into :_ud_max_label_length trimmed

        from work.&_ud_temp_data.
        where &_ud_count_var.=1;

    quit;

    %if &sqlrc. ne 0 %then %goto cleanup;

    /* Determine character lengths required for replacement */
    %do _ud_i=1 %to &_ud_n.;

        %let _ud_length_&_ud_i.=%sysfunc(max(
            &_ud_max_label_length.,
            &&_ud_length_&_ud_i.));

    %end;

    /* Determine lookup variable lengths */
    %let _ud_dsid=%sysfunc(open(work.&_ud_temp_data.,i));

    %if &_ud_dsid.=0 %then %goto cleanup;

    %let _ud_j=%sysfunc(varnum(&_ud_dsid.,&_ud_key_var.));

    %let _ud_col_length=%sysfunc(varlen(&_ud_dsid.,&_ud_j.));

    %let _ud_label_pos=%sysfunc(varnum(
        &_ud_dsid.,&_ud_label_var.));

    %let _ud_max_label_length=%sysfunc(varlen(
        &_ud_dsid.,&_ud_label_pos.));

    %let _ud_rc=%sysfunc(close(&_ud_dsid.));

    /* Replace selected values while preserving column order */
    data work.&_ud_lookup.;

        retain
            %do _ud_i=1 %to &_ud_nvars.;

                %unquote(%superq(_ud_original_&_ud_i.))

            %end;
        ;

        length
            %do _ud_i=1 %to &_ud_n.;

                %unquote(%superq(_ud_column_&_ud_i.))
                $&&_ud_length_&_ud_i.

            %end;
        ;

        length &_ud_key_var. $&_ud_col_length.
               &_ud_label_var. $&_ud_max_label_length.
               &_ud_count_var. 8;

        if _n_=1 then do;

            declare hash &_ud_hash_name.(
                dataset:"work.&_ud_temp_data.");

            &_ud_hash_name..defineKey("&_ud_key_var.");

            &_ud_hash_name..defineData(
                "&_ud_label_var.","&_ud_count_var.");

            &_ud_hash_name..defineDone();

            call missing(
                &_ud_key_var.,
                &_ud_label_var.,
                &_ud_count_var.);

        end;

        set %unquote(%superq(_ud_target));

        array &_ud_array_name. {*} $
            %do _ud_i=1 %to &_ud_n.;

                %unquote(%superq(_ud_column_&_ud_i.))

            %end;
        ;

        do &_ud_index_var.=1 to dim(&_ud_array_name.);

            if not missing(
                &_ud_array_name.[&_ud_index_var.]) then do;

                if missing(symget("_ud_variable_list")) or
                   findw(symget("_ud_variable_list"),
                         strip(&_ud_array_name.[&_ud_index_var.]),
                         "|","it")>0 then do;

                    /* Prevent false matches caused by truncation */
                    if lengthn(strip(
                        &_ud_array_name.[&_ud_index_var.]))
                        > &_ud_col_length. then

                        &_ud_rc_var.=1;

                    else do;

                        &_ud_key_var.=lowcase(strip(
                            &_ud_array_name.[&_ud_index_var.]));

                        &_ud_rc_var.=&_ud_hash_name..find();

                    end;

                    /* Replace only uniquely resolved values */
                    if &_ud_rc_var.=0 and
                       &_ud_count_var.=1 then

                        &_ud_array_name.[&_ud_index_var.]=
                            &_ud_label_var.;

                    else if "&_ud_warn."="TRUE" then do;

                        if &_ud_rc_var. ne 0 then

                            put "WARNING: No label found for: "
                                &_ud_array_name.[&_ud_index_var.];

                        else

                            put "WARNING: Multiple labels found for: "
                                &_ud_array_name.[&_ud_index_var.];

                    end;

                end;

            end;

        end;

        drop &_ud_key_var.
             &_ud_label_var.
             &_ud_count_var.
             &_ud_index_var.
             &_ud_rc_var.;

    run;

    %if &syserr.>4 %then %goto cleanup;

    /* Replace original dataset after successful processing */
    data %unquote(%superq(_ud_target));

        set work.&_ud_lookup.;

    run;

    /* Release temporary resources */
    %cleanup:

    proc datasets library=work nolist nowarn;

        delete &_ud_lookup. &_ud_temp_data.;

    quit;

%mend use_dictionary;
