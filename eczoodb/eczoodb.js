import debug_mod from 'debug';
const debug = debug_mod("eczoodb");

import loMerge from 'lodash/merge.js';

import { zoo_permalinks } from './permalinks.js';

import { ZooDb } from '@phfaist/zoodb';
import { makeStandardZooDb } from '@phfaist/zoodb/std/stdzoodb';
import { ComputedDataProcessor } from '@phfaist/zoodb/dbprocessor/computeddata';
import { is_fragment, format_diagnostic } from '@phfaist/zoodb/zooflm/engine';

import { CiteSourceExternalQecdbOrg } from './citeextsources.js';

import { schema_root_dir_default } from './dirs_defaults.js';

import { objects_config } from './objects_config.js';


// -----------------------------------------------------------------------------


//
// The settings of the FLM engine's standard features where the EC zoo writes
// differently from the engine's defaults (as the former FLM layer did).  A
// browser app that renders the zoo's data dump creates its engine with the
// same configuration (`flm_options.engine`).  Each map given here replaces
// the feature's default map as a whole, so every entry is written out.
//
const eczoo_flm_engine_settings = {
    // floats numbered with capital Roman numerals: "Figure I", "Table II"
    floats: {
        types: {
            figure: {
                label_types: ['figure'],
                caption_name: 'Figure',
                numbering: 'auto-numbered',
                number_format: { initial: 'I' },
                words: {
                    base: { one: 'Fig.~', other: 'Figs.~' },
                    variants: { capital: { one: 'Figure~', other: 'Figures~' } },
                },
                handlers: ['includegraphics'],
                scoped_packages: ['flm.graphics.includegraphics'],
            },
            table: {
                label_types: ['table'],
                caption_name: 'Table',
                numbering: 'auto-numbered',
                number_format: { initial: 'I' },
                words: {
                    base: { one: 'Tab.~', other: 'Tabs.~' },
                    variants: { capital: { one: 'Table~', other: 'Tables~' } },
                },
                handlers: ['cells', 'includegraphics'],
                scoped_packages: ['flm.cells.environment', 'flm.graphics.includegraphics'],
            },
        },
    },
    // footnotes numbered with letters: a, b, c, ...
    xnotes: {
        kinds: {
            footnote: {
                latex_command: 'footnote',
                commands: ['footnote'],
                words: {
                    base: { one: 'Footnote~', other: 'Footnotes~' },
                    variants: { capital: { one: 'Footnote~', other: 'Footnotes~' } },
                },
                label_type: 'fn',
                numbered: true,
                number_format: { formats: '#{alph}' },
                within: null,
                mark: { formats: '#{alph}' },
                placement: 'list',
                layout: 'inline-or-blocks',
                title: 'Footnotes',
                title_level: 2,
                backlink: '↩',
            },
        },
    },
    // \paragraph is a run-in heading
    headings: {
        headings: Object.fromEntries([
            ['section', 1, null, '#{arabic}', false],
            ['subsection', 2, { parents: { one: 'flm.headings.section' },
                                joiner: { joined: '.' }, no_restart: false },
             '#{arabic}', false],
            ['subsubsection', 3, { parents: { one: 'flm.headings.subsection' },
                                   joiner: { joined: '.' }, no_restart: false },
             '#{arabic}', false],
            ['paragraph', 4, { parents: { any: [ 'flm.headings.section',
                                                 'flm.headings.subsection',
                                                 'flm.headings.subsubsection' ] },
                               joiner: 'bare', no_restart: false },
             '#{alph}', true],
            ['subparagraph', 5, { parents: { one: 'flm.headings.paragraph' },
                                  joiner: { joined: '.' }, no_restart: false },
             '#{alph}', false],
        ].map( ([kind, level, within, number_format, run_in]) => [kind, {
            docs: '',
            level,
            counter: `flm.headings.${kind}`,
            style: `flm.headings.style.${kind}`,
            within,
            number_format: { formats: number_format },
            title_number_format: '#{number}. ',
            skip_toc: false,
            run_in,
            ref_kind: 'section',
            label_types: ['sec', 'topic'],
            anchor_prefix: 'sec',
        }] )),
    },
    // in a field, \section is <h2> (the field's own heading's level),
    // \subsection <h3> and \subsubsection <h4>; the headings above the lists
    // of footnotes and of references stay <h2>; no stop after a run-in
    // heading (\paragraph), which the site's stylesheet follows with a dash
    html: {
        heading_tags: { section: 'h2', subsection: 'h3', subsubsection: 'h4' },
        run_in_stop: '',
    },
};


//
// A diagnostic switch for inspection builds while the flm-rs finding F1 is
// open (a citation key holding a straight quote, an apostrophe or `--` is
// looked up after the typography rewrite when rendering, so its entry is not
// found: the Error `flm.citations.no-entry`).  With
// ECZOO_FLM_CONTINUE_WITH_ERRORS=1 in the environment, the FLM error policy
// is 'continue': the pages print their FLM errors and the build goes on,
// rendering the recovery markup.  Off by default: the site is built without
// it, and an FLM error stops the build.  (Read through `globalThis.process`,
// so that a browser bundle neither inlines nor polyfills it; there it is
// off.)
//
const flm_continue_with_errors =
    ((globalThis.process?.env?.ECZOO_FLM_CONTINUE_WITH_ERRORS ?? 0) != 0);


const default_config = {

    continue_with_errors: flm_continue_with_errors,

    use_relations_populator: null,

    use_gitlastmodified_processor: null,

    use_flm_engine: null,

    use_flm_processor: null,

    flm_options: {

        allow_unresolved_references: false,
        allow_unresolved_citations: false,

        engine: {
            settings: eczoo_flm_engine_settings,
        },

        refs:  {
            code: {
                // the standalone fragment of the code's name
                formatted_ref_flm_text_fn: (codeid, code) => code.name,
            },
            codelist: {
                // the standalone fragment of the code list's title
                formatted_ref_flm_text_fn: (codelistid, codelist) => codelist.title,
            },
            user: {
                formatted_ref_flm_text_fn: (userid, user) => user.name,
            },
        },

        citations: {
            csl_style: null, // CSL style (XML data)
            override_arxiv_dois_file:
                'code_extra/override_arxiv_dois.yml',
            preset_bibliography_files: [
                'code_extra/bib_preset.yml',
            ],
            default_user_agent: null,
            // cache_file: ......, // set with "full options" in fullopts.js

            citation_manager_options: {
                // expired entries that cannot be refreshed are still used for
                // this many days (also caps the sources' max_defer_days)
                ttl_policy: { grace_days: 45 },
            },

            // register custom sources!
            sources: {
                // default, preconfigured sources
                'arxiv': {
                    cache_duration_ms: 60 * 24*3600*1000, // 60 days
                    refresh_batching: {
                        min_batch: 300,
                        max_defer_days: 30,
                        top_up: { min_age_percent: 50, fill: 'chunk' },
                    },
                },
                'doi': {
                    refresh_batching: {
                        min_batch: 50,
                        max_defer_days: 20,
                    },
                },
                'manual': true,
                'preset': true,
                // our custom sources:
                'qecdborg': new CiteSourceExternalQecdbOrg(),
            },
        },
        
        resources: {
            rename_figure_template: null,
            figure_filename_extensions: null,
            graphics_resources_fs_data_dir: null,
        },

    },

    //
    // The plain text of the names and titles (the pages' <title>, the code
    // graph's labels, the code hierarchy's tooltips; EcZooDb.flm_text()) is
    // rendered by a second FLM engine, `zoo_flm_text_engine`: the zoo's
    // engine configuration (`flm_options.engine`) with this math processor.
    // 'techxt' writes a formula as Unicode text (`\(\mathbb{Z}_q\)` gives
    // `ℤ_𝑞`), where the zoo's engine, whose math processor `passthrough`
    // keeps the formulas for MathJax in the HTML, writes their LaTeX source.
    // The zoo's engine renders every other text (the searchable text, the
    // meta descriptions, the code lists' sort keys).  The second engine runs
    // on the FLM extension core, a larger WebAssembly module.  `null`: no
    // second engine; the names' text comes from the zoo's engine.  (The code
    // graph creates its zoo from the data dump with `null`: the dump holds
    // the text of the names it shows, see EcZooDb.data_dump().)
    //
    flm_text_math: 'techxt',

    use_searchable_text_processor: null,

    searchable_text_options: {
        object_types: ['code',]  // only search for codes
    },

    zoo_permalinks,

};



// The fragments that the computed `short_name` makes (and not the fields it
// may return as they are: a code's `short_name` or `name`, which the FLM
// processor owns).
const computed_short_name_fragments = new WeakSet();

// The plain text of the standalone fields that EcZooDb.flm_text() rendered,
// by fragment of the zoo's engine.
const flm_text_by_fragment = new WeakMap();

// Whether FLM source may hold a formula (`\(`, `\[`, an environment,
// `\ensuremath`; the zoo's engine does not read `$`): EcZooDb.flm_text()
// gives the text of a source without one from the zoo's engine, whose text is
// then the same and much faster to render (a render on the text engine costs
// a few milliseconds even without a formula: the math-techxt extension runs
// in an interpreter).  A formula this misses keeps its LaTeX source in the
// text, as the zoo's engine writes it.
const flm_source_may_hold_math_rx = /\\[([]|\\begin\b|\\ensuremath\b/;

// The fields whose plain text the data dump holds (`_flm_text_snippets`, see
// EcZooDb.data_dump()), by object type: the names the code graph shows.
const flm_text_snippets_dump_fields = {
    code: ['name'],
    domain: ['name'],
    kingdom: ['name'],
};


const _EcZooDbComputedData = {
    //
    // Object computed properties
    //

    // In these methods, ‘this’ refers to the EcZooDb instance

    user: {
        earliest_contribution: {
            fn: function (user) {
                if (!user.zoo_contributions || !user.zoo_contributions.code) {
                    return null;
                }
                let earliest_date = null;
                for (const code_contrib of user.zoo_contributions.code) {
                    const d = new Date(code_contrib.date);
                    if (earliest_date === null || (d - earliest_date < 0)) {
                        earliest_date = d;
                    }
                }
                return earliest_date;
            },
        },
    },

    code: {
        short_name: {
            fn: function (code) { // capture "this"
                
                const eczoodb = this;
                //debug(`computed_data_spec: code.short_name.fn():`, { eczoodb });

                if (code.short_name != null && code.short_name !== '') {
                    return code.short_name;
                }
                let name = code.name;
                let short_name = null;
                if (eczoodb.config.use_flm_processor) {
                    name = name.source;
                }
                if (name.endsWith(" code")) {
                    short_name = name.slice(0, -(" code".length));
                }
                if (short_name !== null) {
                    if (eczoodb.config.use_flm_processor) {
                        // The name's source without its end: the origin is
                        // the name's (with its position in the file), for a
                        // computed field `short_name`.  Released when a
                        // reload replaces the code (EcZooDb.update_objects()).
                        const { label: name_label_, ...name_origin } = code.name.origin;
                        const fragment = eczoodb.zoo_flm_engine.make_fragment(
                            short_name,
                            {
                                origin: { ...name_origin, field: 'short_name' },
                                layout: 'inline',
                                standalone: true,
                            }
                        );
                        computed_short_name_fragments.add(fragment);
                        return fragment;
                    } else {
                        return short_name;
                    }
                }

                return code.name;
            },
        },
    },
};


export class EcZooDb extends ZooDb
{
    static EcZooDbComputedData = _EcZooDbComputedData;

    constructor(options)
    {
        super(options);
    }

    //
    // A reload (dev mode) computes the computed data of the objects it
    // updates again: the computed `short_name` fragments of the codes it
    // replaces are released once the update has succeeded, as the FLM
    // processor releases the replaced objects' own fragments.
    //
    async update_objects(db_objects)
    {
        const replaced_fragments = [];
        const computed_code_values = this.scratch.computed_data_values?.code ?? {};
        for (const code_id of Object.keys(db_objects.code ?? {})) {
            const value = computed_code_values[code_id]?.short_name;
            if (computed_short_name_fragments.has(value)) {
                replaced_fragments.push(value);
            }
        }
        await super.update_objects(db_objects);
        this.zoo_flm_engine.release(replaced_fragments);
    }

    /**
     * The plain text of a standalone FLM field of the zoo's engine (a name, a
     * title), for places that show text and not HTML: rendered by the text
     * engine `zoo_flm_text_engine` (see `flm_text_math` in the default
     * config), its formulas as Unicode text, and remembered per fragment.  A
     * render with an Error is printed and gives the zoo's engine's text
     * instead (the formulas' LaTeX source).  The text of a field that a data
     * dump's `_flm_text_snippets` holds (load_flm_text_snippets()) is taken
     * from there, by the fragment's origin (object type, ID and field).
     * Without a text engine, for a fragment that is not standalone, or for
     * one whose source holds no formula, the zoo's engine's text snippet.  A
     * value that is not a fragment (a plain string, `null`) is returned as
     * it is.
     */
    flm_text(value)
    {
        if (!is_fragment(value)) {
            return value;
        }
        let loaded = this._loaded_flm_text_snippets;
        for (const key of [value.origin.object_type, value.origin.object_id, value.origin.field]) {
            loaded = (loaded != null && typeof loaded === 'object' && Object.hasOwn(loaded, key))
                ? loaded[key] : undefined;
        }
        if (typeof loaded === 'string') {
            return loaded;
        }
        const text_engine = this.zoo_flm_text_engine;
        if (text_engine == null || !value.standalone
            || !flm_source_may_hold_math_rx.test(value.source)) {
            return this.zoo_flm_engine.snippet(value, 'text');
        }
        let text = flm_text_by_fragment.get(value);
        if (text !== undefined) {
            return text;
        }
        const fragment = text_engine.make_fragment(value.source, {
            origin: value.origin,
            layout: value.layout,
            standalone: true,
            error_policy: 'continue',
        });
        try {
            const result = text_engine.render_fragment(fragment, {
                output: 'text',
                error_policy: 'continue',
            });
            // (the render repeats the parse's errors)
            const messages = new Set(
                [...fragment.diagnostics, ...result.diagnostics].map(format_diagnostic)
            );
            for (const message of messages) {
                console.warn(`Plain text of ${value.origin.label}: ${message}`);
            }
            if (fragment.diagnostics.some( (d) => d.severity === 'error' ) || result.has_errors) {
                console.warn(`Plain text of ${value.origin.label}: using the formulas' source`);
                text = this.zoo_flm_engine.snippet(value, 'text');
            } else {
                text = result.text;
            }
        } finally {
            text_engine.release(fragment);
        }
        flm_text_by_fragment.set(value, text);
        return text;
    }

    /**
     * The zoo's data dump (ZooDb.data_dump()), with `_flm_text_snippets`:
     * the plain text (flm_text()) of the names the code graph shows, for a
     * browser app that creates its zoo from the dump without a text engine
     * (load_flm_text_snippets()).  A tree `{ OBJECT_TYPE: { OBJECT_ID: {
     * FIELD: text } } }` (the fields of `flm_text_snippets_dump_fields`)
     * holding only the texts that differ from the FLM engine's text snippets
     * of the dump (`zooflm.snippets`): those of the names with a formula.
     * Internal to the EC zoo: its form may change.  Left out of a raw dump
     * (`use_raw_db_data`).
     */
    async data_dump(options = {})
    {
        const data = await super.data_dump(options);
        if ((options.use_raw_db_data ?? false) || this.zoo_flm_engine == null) {
            return data;
        }
        const snippets = {};
        for (const [object_type, fieldnames] of Object.entries(flm_text_snippets_dump_fields)) {
            for (const [object_id, obj] of Object.entries(this.objects[object_type] ?? {})) {
                for (const fieldname of fieldnames) {
                    const fragment = obj[fieldname];
                    if (!is_fragment(fragment) || !fragment.standalone) {
                        continue;
                    }
                    const text = this.flm_text(fragment);
                    if (text === this.zoo_flm_engine.snippet(fragment, 'text')) {
                        continue;
                    }
                    snippets[object_type] ??= {};
                    snippets[object_type][object_id] ??= {};
                    snippets[object_type][object_id][fieldname] = text;
                }
            }
        }
        data._flm_text_snippets = snippets;
        return data;
    }

    /**
     * Installs the `_flm_text_snippets` of a data dump (data_dump()), which
     * flm_text() then gives for the fields they hold.  For a zoo whose
     * objects come from the same dump (the code graph).
     */
    load_flm_text_snippets(snippets)
    {
        this._loaded_flm_text_snippets = snippets ?? null;
    }

    //
    // Helpers for computed-data accessors -
    //
    codelist_compiled_code_id_list(code)
    {
        return this.codelist_compiled_codes_info(code).code_id_list;
    }
    codelist_compiled_code_list(code)
    {
        return this.codelist_compiled_codes_info(code).code_list;
    }
    codelist_compiled_code_id_set(code)
    {
        return this.codelist_compiled_codes_info(code).code_id_set;
    }

    //
    // Helpers, visitors, etc.
    //

    /**
     * Do a simple breadth-first visit of nodes starting from the given `code`
     * following the relation type specifed by `relation_properties` which must
     * be a list of one or more of ['parents', 'cousins', 'parent_of',
     * 'cousin_of'].  For 'parent_of' and 'cousin_of', the relations DB
     * processor must have been installed.
     *
     * The callback `callback(code)` is invoked for each visited code; it should
     * return `true` to stop visiting.
     * 
     * You can specify a predicate to test whether or not to follow a specific
     * relation.  The predicate is called as
     * ``predicate_relation(code, code_neighbor_relation, relation_property)``
     * with `code` = the currently visited code, `code_neighbor_relation` = the
     * relation object (e.g. typically with 'code_id' and 'detail' properties)
     * and `relation_property` the property name that describes the relation type
     * (e.g. 'parent_of').  The predicate's return value, evaluated as a boolean
     * indicates whether or not to follow that relation.
     */
    code_visit_relations(code, { relation_properties, callback,
                                 predicate_relation })
    {
        let Q = [ {
            code,
            reached_from_code: null,
            reached_from_code_info: null,
            relation_object: null,
        } ];
        let explored = {};
        explored[code.code_id] = true;

        while (Q.length) {
            const visit_code_info = Q.shift();
            const visit_code = visit_code_info.code;
            const callback_result = callback(visit_code, {...visit_code_info});
            if (callback_result === true) {
                return;
            }
            for (const relation_property of relation_properties) {
                if (!visit_code.relations || !visit_code.relations[relation_property]) {
                    continue;
                }
                let code_neighbor_relations = visit_code.relations[relation_property];
                for (const code_neighbor_relation of code_neighbor_relations) {
                    if (predicate_relation != null
                        && !predicate_relation(visit_code, code_neighbor_relation,
                                               relation_property)) {
                        continue;
                    }
                    const n_code_id = code_neighbor_relation.code_id;
                    if (explored[n_code_id]) {
                        continue;
                    }
                    explored[n_code_id] = true;
                    Q.push( {
                        code: this.objects.code[n_code_id],
                        reached_from_code: visit_code,
                        reached_from_code_info: visit_code_info,
                        relation_object: code_neighbor_relation,
                    });
                }
            }
        }
    }

    code_is_descendant_of(code, parent_code_id)
    {
        let result = false;
        this.code_visit_relations(code, {
            relation_properties: ['parents'],
            callback: (code) => {
                if (code.code_id === parent_code_id) {
                    result = true;
                    return true;
                }
            },
        });
        return result;
    }

    code_is_cousin_of(code, cousin_code_id)
    {
        if (code.relations == null) {
            return false;
        }
        for (const rel_type of ['cousins', 'cousin_of']) {
            if (code.relations[rel_type] == null) {
                continue;
            }
            for (const rel_info of code.relations[rel_type]) {
                if (rel_info.code_id === cousin_code_id) {
                    return true;
                }
            }
        }
        return false;
    }

    // see also code_get_parent_domain(), code_get_parent_kingdom() if you're only
    // interested in primary-parent domain/kingdom root parent.
    code_parent_domains(code, { find_domain_id, only_primary_parent_relation } = {})
    {
        let predicate_relation = null;
        if (only_primary_parent_relation ?? false) {
            predicate_relation = (code, relation, relation_property_) =>
                this.code_is_primary_parent(relation.code, code)
                ;
        }

        let domains = new Set();
        this.code_visit_relations(code, {
            relation_properties: ['parents'],
            callback: (code_visit) => {
                const codedomainrels = code_visit.relations?.root_for_domain;
                const codekingdomrels = code_visit.relations?.root_for_kingdom;
                //debug(`Visiting ${code_visit.code_id}, root_for_domain=${codedomainrels?.map( r => r.domain_id )}, root_for_kingdom=${codekingdomrels?.map( r => r.kingdom_id )}, domains from root_for_kingdoms = ${codekingdomrels?.map( r => r.kingdom.parent_domain?.domain_id )}`);
                if (codedomainrels && codedomainrels.length) {
                    for (const { domain_id, domain } of codedomainrels) {
                        domains.add(domain);
                        if (find_domain_id != null && domain_id === find_domain_id) {
                            return true;
                        }
                    }
                }
                if (codekingdomrels && codekingdomrels.length) {
                    for (const { kingdom } of codekingdomrels) {
                        const { domain_id, domain } = kingdom.parent_domain;
                        if (domain != null) {
                            domains.add(domain);
                            if (find_domain_id != null && domain_id === find_domain_id) {
                                return true;
                            }
                        }
                    }
                }
            },
            predicate_relation,
        });
        return Array.from(domains);
    }

    // see also code_get_parent_domain(), code_get_parent_kingdom() if you're only
    // interested in primary-parent domain/kingdom root parent.
    code_parent_kingdoms(code, { find_kingdom_id, only_primary_parent_relation } = {})
    {
        let predicate_relation = null;
        if (only_primary_parent_relation ?? false) {
            predicate_relation = (code, relation, relation_property_) =>
                this.code_is_primary_parent(relation.code, code)
                ;
        }

        let found_kingdoms = new Set();
        this.code_visit_relations(code, {
            relation_properties: ['parents'],
            callback: (code_visit) => {
                const codekingdomrels = code_visit.relations?.root_for_kingdom;
                if (codekingdomrels && codekingdomrels.length) {
                    for (const { kingdom_id, kingdom } of codekingdomrels) {
                        found_kingdoms.add(kingdom);
                        if (find_kingdom_id != null && kingdom_id === find_kingdom_id) {
                            return true;
                        }
                    }
                }
            },
            predicate_relation,
        });
        return Array.from(found_kingdoms);
    }

    code_is_property_code(code)
    {
        // a code is defined as being a "property code" if it does not belong to any
        // kingdom through a primary-parent relationship.
        let primary_parent_kingdoms = this.code_parent_kingdoms(
            code, { only_primary_parent_relation: true }
        );
        if (primary_parent_kingdoms && primary_parent_kingdoms.length) {
            // this code belongs to a kingdom --- not a property code
            return false;
        }
        return true;
    }

    code_is_primary_parent(parent_code, child_code)
    {
        // if child_code is a kingdom root code, then it "the kingdom itself is
        // the primary parent" (it's the most important "parent" in the code graph,
        // and a code can have at most one primary parent).
        const child_relations = child_code.relations;
        if (child_relations == null) {
            return false;
        }
        if (child_relations.root_for_domain != null
            && child_relations.root_for_domain.length >= 1) {
            return false;
        }
        if (child_relations.root_for_kingdom != null
            && child_relations.root_for_kingdom.length >= 1) {
            return false;
        }
        if (child_relations.parents?.[0]?.code_id === parent_code.code_id) {
            return true;
        }
        return false;
    }

    /** Returns { code: , domain: , kingdom: , relation_object: } | null,
     * with the information on the primary parent code/domain/kingdom, with N/A
     * fields set to null.  If the code has no primary parent, returns null. */
    code_get_primary_parent(code)
    {
        const relations = code.relations;
        if (relations == null) {
            return null;
        }
        let root_for_domain = relations.root_for_domain;
        if (root_for_domain != null && root_for_domain.length > 0) {
            if (root_for_domain.length > 1) {
                throw new Error(
                    `Code ${code.code_id} is root code for multiple `
                    + `domains: ` + root_for_domain.map((k) => k.domain_id).join(', ')
                );
            }
            return {
                domain: root_for_domain[0].domain,
                relation_object: root_for_domain[0]
            };
        }
        let root_for_kingdom = relations.root_for_kingdom;
        if (root_for_kingdom != null && root_for_kingdom.length > 0) {
            if (root_for_kingdom.length > 1) {
                throw new Error(
                    `Code ${code.code_id} is root for multiple `
                    + `kingdoms: ` + root_for_kingdom.map((k) => k.kingdom_id).join(', ')
                );
            }
            return {
                kingdom: root_for_kingdom[0].kingdom,
                relation_object: root_for_kingdom[0]
            };
        }
        const parents = relations.parents;
        if (parents != null && parents.length > 0) {
            return {
                code: parents[0].code,
                relation_object: parents[0],
            }
        }
        return null;
    }
    /**
     * Returns an array of *parent code relation objects* that are secondary parents.
     * These are all parents (ie immediate parents) that are not a primary parent.
     * This returns either `relations.parents` or `relations.parents.slice(1)`, depending
     * on whether or not the first parent is a primary parent (e.g. it isn't for a domain
     * or kingdom root code).
     */
    code_get_secondary_parents(code)
    {
        const relations = code.relations;
        if (relations == null || relations.parents == null || relations.parents.length == 0) {
            return [];
        }
        let root_for_domain = relations.root_for_domain;
        if (root_for_domain != null && root_for_domain.length > 0) {
            // is a root domain code - all listed parents are secondary parents
            return relations.parents;
        }
        let root_for_kingdom = relations.root_for_kingdom;
        if (root_for_kingdom != null && root_for_kingdom.length > 0) {
            // is a kingdom domain code - all listed parents are secondary parents
            return relations.parents;
        }
        return relations.parents.slice(1);
    }

    /**
     * Follows primary-parent relationships upwards as long as possible.  When
     * no further primary-parent is found (e.g., for a root property code or for
     * a domain/kingdom root code), then information about that code is returned.
     * 
     * Returns an object
     * `{ primary_parent_root_code, primary_parent_chain_code_ids }`
     * containing the root code object and the chain (an array) of `code_id`'s
     * explored until we reached the root code.
     */
    code_get_primary_parent_root(code, { include_domain_kingdom_root_info }={})
    {
        // Primary parent relationship = first parent in the parents: list, except for
        // domain and kingdom root codes (in which case the domain or kingdom node is
        // the 'primary parent')

        // follow primary parent relationship to determine a root code
        // whether we're part of a kingdom.
        let primary_parent_root_code = code;
        let is_root_code = true;
        // detect any cycles so we can report an error.
        let primary_parent_chain_code_ids = [ code.code_id ];
        while ( (primary_parent_root_code.relations?.root_for_kingdom == null
                    || primary_parent_root_code.relations?.root_for_kingdom?.length == 0)
                && (primary_parent_root_code.relations?.root_for_domain == null
                    || primary_parent_root_code.relations?.root_for_domain?.length == 0)
                && primary_parent_root_code.relations?.parents?.length > 0 ) {
            primary_parent_root_code = primary_parent_root_code.relations.parents[0].code;
            is_root_code = false;
            const primary_parent_root_code_id = primary_parent_root_code.code_id;
            if (primary_parent_chain_code_ids.includes(primary_parent_root_code_id)) {
                const seenCodeChainNames = [].concat(
                    primary_parent_chain_code_ids,
                    [ primary_parent_root_code_id ]
                ).map( (cId) => {
                    let c = this.objects.code[cId];
                    return `‘${c.name.source ?? c.name}’ (${c.code_id})`;
                } );
                throw new Error(
                    `Detected cycle in primary-parent relationships: `
                    + seenCodeChainNames.join(' → ')
                );
            } else {
                primary_parent_chain_code_ids.push( primary_parent_root_code_id );
            }
        }
        let info = {
            primary_parent_root_code,
            primary_parent_chain_code_ids,
            is_root_code,
        };
        if (include_domain_kingdom_root_info) {
            let parent_domain =  null;
            let parent_kingdom = null;
            let is_domain_root_code = false;
            let is_kingdom_root_code = false;

            let root_for_domain = primary_parent_root_code.relations?.root_for_domain;
            if (root_for_domain != null && root_for_domain.length > 0) {
                if (root_for_domain.length > 1) {
                    throw new Error(
                        `Code ${primary_parent_root_code.code_id} is root code for multiple `
                        + `domains: ` + root_for_domain.map((k) => k.domain_id).join(', ')
                    );
                }
                parent_domain = root_for_domain[0].domain;
                parent_kingdom = null;
                is_domain_root_code = is_root_code;
                is_kingdom_root_code = false;
            } else {
                let root_for_kingdom = primary_parent_root_code.relations?.root_for_kingdom;
                if (root_for_kingdom != null && root_for_kingdom.length > 0) {
                    if (root_for_kingdom.length > 1) {
                        throw new Error(
                            `Code ${primary_parent_root_code.code_id} is root for multiple `
                            + `kingdoms: ` + root_for_kingdom.map((k) => k.kingdom_id).join(', ')
                        );
                    }
                    parent_kingdom = root_for_kingdom[0].kingdom;
                    parent_domain = parent_kingdom?.parent_domain;
                    is_domain_root_code = false;
                    is_kingdom_root_code = is_root_code;
                }
            }

            info.parent_domain = parent_domain;
            info.parent_kingdom = parent_kingdom;
            info.is_domain_root_code = is_domain_root_code;
            info.is_kingdom_root_code = is_kingdom_root_code;
        }
        return info;
    }

    code_get_parent_domain(code, { primary_parent_root_code }={})
    {
        if (primary_parent_root_code == null) {
            ({ primary_parent_root_code } = this.code_get_primary_parent_root(code));
        }

        let root_for_domain = primary_parent_root_code.relations?.root_for_domain;
        if (root_for_domain != null && root_for_domain.length > 0) {
            if (root_for_domain.length > 1) {
                throw new Error(
                    `Code ${primary_parent_root_code.code_id} is root code for multiple domains: `
                    + root_for_domain.map((k) => k.domain_id).join(', ')
                );
            }
            return root_for_domain[0].domain;
        }

        let root_for_kingdom = primary_parent_root_code.relations?.root_for_kingdom;
        if (root_for_kingdom != null && root_for_kingdom.length > 0) {
            if (root_for_kingdom.length > 1) {
                throw new Error(
                    `Code ${primary_parent_root_code.code_id} is root for multiple kingdoms: `
                    + root_for_kingdom.map((k) => k.kingdom_id).join(', ')
                );
            }
            return root_for_kingdom[0].kingdom?.parent_domain;
        }

        return null;
    }

    code_get_parent_kingdom(code, { primary_parent_root_code }={})
    {
        if (primary_parent_root_code == null) {
            ({ primary_parent_root_code } = this.code_get_primary_parent_root(code));
        }

        let root_for_kingdom = primary_parent_root_code.relations?.root_for_kingdom;
        if (root_for_kingdom == null || root_for_kingdom.length === 0) {
            return null;
        }

        if (root_for_kingdom.length > 1) {
            throw new Error(
                `Code ${primary_parent_root_code.code_id} is a root code for multiple kingdoms: `
                + root_for_kingdom.map((k) => k.kingdom_id).join(', ')
            );
        }

        return root_for_kingdom[0].kingdom;
    }

    code_get_family_tree(
        root_code, {
            parent_child_sort,
            only_primary_parent_relation,
            return_relation_info,
            predicate_relation,
        } = {}
    )
    {
        let predicate_relation_list = [];
        if (only_primary_parent_relation ?? false) {
            predicate_relation_list.push(
                (code, relation, relation_property_) =>
                    this.code_is_primary_parent(code, relation.code)
            );
        }
        if (predicate_relation) {
            predicate_relation_list.push(predicate_relation);
        }

        let predicate_relation_full = null;
        if (predicate_relation_list.length) {
            predicate_relation_full = (c, relation, relation_property) => {
                for (const fn of predicate_relation_list) {
                    if (!fn(c, relation, relation_property)) {
                        return false;
                    }
                }
                return true;
            }
        }

        let family_tree_codes = [];
        this.code_visit_relations(root_code, {
            relation_properties: ['parent_of'],
            callback: (code, relation_info) => {
                if (return_relation_info) {
                    family_tree_codes.push(relation_info);
                } else {
                    family_tree_codes.push(code);
                }
            },
            predicate_relation: predicate_relation_full,
        });
        
        if (parent_child_sort ?? true) {
            // enforce the returned array to be topologically sorted, i.e., a
            // parent always appears before any of its children in the list.
            // Simple BFS doesn't always enforce this on its own
            // (cf. https://stackoverflow.com/a/35458168/1694896)
            if (return_relation_info) {
                // remember, if return_relation_info==true, then the elements of
                // `ancestor_codes` are objects with info with a field 'code'
                // containing the code object
                const family_tree_code_objects = family_tree_codes.map( (x) => x.code );
                const info_by_code_id = Object.fromEntries(
                    family_tree_codes.map( (x) => [x.code.code_id, x] )
                );
                const sorted = this.code_parent_child_sort(family_tree_code_objects);
                return sorted.map( (c) => info_by_code_id[c.code_id] );
            } else {
                return this.code_parent_child_sort(family_tree_codes);
            }
        }

        return family_tree_codes;
    }

    code_get_ancestors(code, {
        parent_child_sort,
        only_primary_parent_relation,
        skip_first_primary_parent_relation,
        return_relation_info,
        predicate_relation,
    } = {})
    {
        let predicate_relation_list = [];
        if (only_primary_parent_relation ?? false) {
            predicate_relation_list.push(
                (c, relation, relation_property_) =>
                    this.code_is_primary_parent(relation.code, c)
            );
        }
        if (skip_first_primary_parent_relation ?? false) {
            predicate_relation_list.push(
                (c, relation, relation_property_) =>
                    (c !== code) || !this.code_is_primary_parent(relation.code, c)
            );
        }
        if (predicate_relation) {
            predicate_relation_list.push(predicate_relation);
        }

        let predicate_relation_full = null;
        if (predicate_relation_list.length) {
            predicate_relation_full = (c, relation, relation_property) => {
                for (const fn of predicate_relation_list) {
                    if (!fn(c, relation, relation_property)) {
                        return false;
                    }
                }
                return true;
            }
        }

        let ancestor_codes = [];
        this.code_visit_relations(code, {
            relation_properties: ['parents'],
            callback: (code, relation_info) => {
                if (return_relation_info) {
                    ancestor_codes.push(relation_info);
                } else {
                    ancestor_codes.push(code);
                }
            },
            predicate_relation: predicate_relation_full,
        });
        
        if (parent_child_sort ?? true) {
            // enforce the returned array to be topologically sorted, i.e., a
            // parent always appears before any of its children in the list.
            // Simple BFS doesn't always enforce this on its own
            // (cf. https://stackoverflow.com/a/35458168/1694896)
            if (return_relation_info) {
                // remember, if return_relation_info==true, then the elements of
                // `ancestor_codes` are objects with info with a field 'code'
                // containing the code object
                const ancestor_code_objects = ancestor_codes.map( (x) => x.code );
                const info_by_code_id = Object.fromEntries(
                    ancestor_codes.map( (x) => [x.code.code_id, x] )
                );
                const sorted = this.code_parent_child_sort(ancestor_code_objects);
                return sorted.map( (c) => info_by_code_id[c.code_id] );
            } else {
                return this.code_parent_child_sort(ancestor_codes);
            }
        }

        return ancestor_codes;
    }

    /**
     * Sort the given list of objects such that parents always appear before any
     * of their children.  Cf. https://en.wikipedia.org/wiki/Topological_sorting
     * 
     * The argument `codes` is expected to be an array of code objects.
     * 
     * A new array is returned; the argument `codes` is not modified.
     */
    code_parent_child_sort(codes)
    {
        // debug(`code_parent_child_sort() `, { codes });

        let sorted = [];

        const orig_code_ids = codes.map( (c) => c.code_id );

        // Using https://en.wikipedia.org/wiki/Topological_sorting#Kahn's_algorithm

        // Internal representation of edges.  It will change along the course of
        // the algorithm.
        let all_child_nodes = {};
        let num_incoming_edges = Object.fromEntries(codes.map( (c) => [c.code_id, 0] ));
        for (const c of codes) {
            if (c.relations != null && c.relations.parent_of != null) {
                // keep only those child codes that are in the original given
                // list and also sort them to preserver order according to that
                // list
                let child_codes_w_orderidx = c.relations.parent_of
                    .map( (c_rel) => [ orig_code_ids.indexOf(c_rel.code_id),  c_rel.code] )
                    .filter( ([cidx, c_]) => (cidx !== -1) ) ;
                child_codes_w_orderidx.sort( (a, b) => a[0] - b[0] );
                const child_codes = child_codes_w_orderidx.map( ([cidx_, c]) => c );
                all_child_nodes[c.code_id] = child_codes;
                for (const child of child_codes) {
                    num_incoming_edges[child.code_id] += 1;
                }
            }
        }

        // find "root nodes" w/o any parents
        let root_nodes = codes.filter( (c) => (num_incoming_edges[c.code_id] === 0) );

        while (root_nodes.length) {
            const n = root_nodes.shift();
            sorted.push(n);
            
            // visit children of n
            let new_root_nodes = []
            while ( all_child_nodes[n.code_id] != null && all_child_nodes[n.code_id].length ) {
                const m = all_child_nodes[n.code_id].shift();
                num_incoming_edges[m.code_id] -= 1;
                if (num_incoming_edges[m.code_id] === 0) {
                    // no other incoming edges
                    new_root_nodes.push(m);
                }
            }
            // prepending the new set of root codes, instead of simply appending
            // each encountered new root code to root_nodes, yields a more
            // friendly ordering of the resulting code list as it picks children
            // of a code before other parent codes, which would visually mess up
            // the different lineage trees.
            root_nodes = new_root_nodes.concat(root_nodes);

            delete all_child_nodes[n.code_id];
        }

        // Let's see if there are any nodes remaining in the graph --- there
        // shouldn't be any as long as there was no cycle originally.
        let cycle_node_idx = Object.values(all_child_nodes).findIndex(
            (children) => (children != null && children.length > 0)
        );
        if (cycle_node_idx !== -1) {
            //
            // There are cycles! Report them.
            //

            const clean_all_child_nodes = () => {
                // Remove any listed children that are not themselves listed
                // as having children.
                for (;;) {
                    let remove_cids = new Set();
                    all_child_nodes = Object.fromEntries(
                        Object.entries(all_child_nodes).map( ([c_id, children]) => {
                            let new_children = (children ?? []).filter( (child) => {
                                const child_id = child.code_id;
                                if ( !Object.hasOwn(all_child_nodes, child_id)
                                     || (all_child_nodes[child_id] == null)
                                     || (all_child_nodes[child_id].length == 0) ) {
                                    return false; // filter this child out
                                }
                                return true;
                            } );
                            if (new_children.length == 0) {
                                remove_cids.add(c_id);
                            }
                            return [c_id, new_children];
                        } )
                    );
                    if (remove_cids.size) {
                        for (const cid of remove_cids) {
                            delete all_child_nodes[cid];
                        }
                    } else {
                        break;
                    }
                }
            };

            clean_all_child_nodes();
            
            // Now start following & reporting cycles.
            let cycles = [];
            
            while (Object.keys(all_child_nodes).length) {
                // pick one node with children.
                const [c_id, children_] = Object.entries(all_child_nodes)[0];

                let this_cycle = [];
                let m = this.objects.code[c_id];
                while (m != null && !this_cycle.includes(m.code_id)) {
                    this_cycle.push(m.code_id);
                    // Pick a child to follow the cycle relationship.  Remove
                    // the child edge as we remove the cycle from the graph.
                    m = all_child_nodes[m.code_id].shift();
                }
                this_cycle.push( c_id ); // repeat the first code ID to make cycle explicit
                
                cycles.push( this_cycle );

                clean_all_child_nodes();
            }

            throw new Error(
                `ERROR: Cycles detected in parent-child relationships:\n`
                + cycles.map(
                    (cyc) => `    ` + cyc.map( (cid) => {
                        const c = this.objects.code[cid];
                        return `‘${c.name.source ?? c.name}’ (${cid})`;
                    } ).join(' → ')
                ).join('\n')
            );
        }

        return sorted;
    }




    //
    // Validate the database.  Enforces any external constraints (e.g. no cycles
    // in the parent-child relationship).
    //

    async validate()
    {
        // any validation done by the parent zoodb object
        super.validate();

        // Check that there are no cycles in parent-child relationships.
        
        // eslint-disable-next-line no-unused-vars
        let all_parent_child_sorted_codes = this.code_parent_child_sort(
            Object.values(this.objects.code)
        );

        let errors = [];

        // Check that all codes are at most root codes of a single domain/kingdom.
        for (const [code_id, code] of Object.entries(this.objects.code)) {
            const root_for_domain = code.relations?.root_for_domain ?? [];
            const root_for_kingdom = code.relations?.root_for_kingdom ?? [];
            if (root_for_domain.length + root_for_kingdom.length > 1) {
                errors.push(
                    `Code ‘${code_id}’ is root code for more than one domain/kingdom: `
                    + [
                        (root_for_domain.length
                         ? `Domain(s): ` + root_for_domain.map((k) => k.domain_id).join(', ')
                         : '')
                        ,
                        (root_for_kingdom.length
                          ? `Kingdom(s): ` + root_for_kingdom.map((k) => k.kingdom_id).join(', ')
                          : '')
                    ].join(' and ')
                );
            }

            const get_rel_key = (relation) => {
                return [code_id, relation.code_id].sort().join(':');
            };
            let all_parent_child_rel_keys = new Set(
                [].concat(code.relations?.parents ?? [], code.relations?.parent_of ?? [])
                .map( (relation_object) => get_rel_key(relation_object) )
            );

            // detect & forbid duplicate cousins.  As we explore cousin relationships,
            // we save a set of all pairs of code ID's (concatenated with ':') with
            // cousin relationships and in which one of the codes is the present
            // code.  Code ID's around the ':' symbol are ordered alphabetically.
            // If we encounter a relation we've already seen, it's an error.
            let all_cousin_rel_keys = new Set();
            const process_cousin_rel = (rel) => {
                if (rel.code_id === code_id) {
                    debug(`Invalid cousin relationship to self: ${code_id}`);
                    errors.push(`Invalid cousin relationship to self: ${code_id}`);
                }
                const key = get_rel_key(rel);
                if (all_parent_child_rel_keys.has(key)) {
                    debug(`Detected same relationship as parent and as cousin: `
                          + `‘${code_id}’↔‘${rel.code_id}`);
                    errors.push(`Detected same relationship as parent and as cousin: `
                                + `‘${code_id}’↔‘${rel.code_id}`);
                }
                if (all_cousin_rel_keys.has(key)) {
                    debug(`Duplicate cousin relationship detected: ‘${code_id}’↔‘${rel.code_id}’`);
                    errors.push(`Duplicate cousin relationship detected: ‘${code_id}’↔‘${rel.code_id}’`);
                }
                all_cousin_rel_keys.add(key);
            };
            for (const rel of code.relations?.cousins ?? []) {
                process_cousin_rel(rel);
            }
            for (const rel of code.relations?.cousin_of ?? []) {
                process_cousin_rel(rel);
            }
        }

        if (errors.length) {
            console.error('🚨 ZOO VALIDATION ERROR(S) 🚨\n' + errors.join('\n'));
            throw new Error(`Zoo validation error(s)!\n`
                            + errors.map(e => '  ▶︎ '+e).join('\n'));
        }
    }
}




//
// ----------------------------------------------------------------------------
//
// createEcZooDb()
//


export async function createEcZooDb(
    config = {},
    { use_schemas_loader, schema_root, schema_add_extension }={}
)
{
    schema_root = schema_root ?? schema_root_dir_default;
    schema_add_extension = schema_add_extension ?? null;

    debug('schema_root is ', { schema_root });

    let schemas_config = {
        schema_root: schema_root,
        schema_rel_path: 'schemas/',
        schema_add_extension: schema_add_extension ?? '.yml',
    };

    if ( ! (use_schemas_loader ?? true) ) {
        schemas_config = false;
    }

    config = loMerge(
        {
            ZooDbClass: EcZooDb,

            extra_db_processors: {
                computed_data: {
                    priority: 10,
                    instance: new ComputedDataProcessor({
                       computed_data: EcZooDb.EcZooDbComputedData,
                    })
                },
            },

            //
            // specify where to find schemas
            //
            schemas: schemas_config,

            // The SchemaLoader will automatically load all files in the
            // folder if the schema_root is a filesystem path.  Otherwise,
            // specify a list of schema names to load here:
            schema_names: Object.entries(objects_config).map(
                ([object_type, object_config]) => object_config.schema_name ?? object_type
            ),

        },
        default_config,
        config,
    );

    const eczoodb = await makeStandardZooDb(config);

    //
    // The text engine of EcZooDb.flm_text() (see `flm_text_math` in the
    // default config), made by the zoo's engine factory from the zoo's
    // configuration with the math processor `flm_text_math`.  Its error
    // policy is 'continue': flm_text() prints a render's diagnostics and
    // falls back to the zoo's engine on an Error.
    //
    eczoodb.zoo_flm_text_engine = null;
    if (eczoodb.zoo_flm_engine != null && eczoodb.config.flm_text_math != null) {
        const zoo_config = eczoodb.config;
        eczoodb.zoo_flm_text_engine = await zoo_config.use_flm_engine({
            config: {
                ...zoo_config,
                flm_options: {
                    ...zoo_config.flm_options,
                    engine: {
                        ...zoo_config.flm_options?.engine,
                        math: zoo_config.flm_text_math,
                    },
                },
            },
            flm_error_policy: 'continue',
        });
    }

    return eczoodb;
}
