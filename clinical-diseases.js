(function (scope, build) {
    'use strict';
    if (typeof module !== 'undefined') module.exports = build;
    else scope.FillBARSClinicalDiseases = build(scope.FillBARSClinicalTools.tools);
})(globalThis, function (tools) {
    'use strict';

    // Sharing is opt-in. The same key can mean different things in different scales.
    const groups = {
        pneumonia: {
            name: 'Внебольничная пневмония',
            ids: ['pneumonia', 'severePneumonia', 'smartCop', 'psi'],
            shared: ['age', 'sex', 'confusion', 'respiratory', 'systolic', 'diastolic', 'pulse', 'temperature',
                'saturation', 'pao2', 'fio2', 'urea', 'multilobar', 'albumin', 'ph', 'platelets', 'sodium', 'glucose', 'hematocrit'],
            fields: { severePneumonia: { minor: ['infiltrates', 'confusion', 'respiratory', 'oxygen', 'urea', 'platelets', 'cold'] } },
            derive(id, values, computed) {
                if (id !== 'severePneumonia') return;
                const minor = new Set(computed.minor);
                if (values.confusion === 'yes') minor.add('confusion');
                if (values.multilobar === 'yes') minor.add('infiltrates');
                computed.minor = [...minor];
            }
        },
        appendicitis: {
            name: 'Подозрение на острый аппендицит', ids: ['appendicitis', 'aas', 'ripasa'],
            shared: ['age', 'sex', 'hours', 'temperature', 'whiteCells', 'neutrophils', 'crp', 'anorexia', 'migration', 'tenderness', 'rebound', 'pain']
        },
        pancreatitis: { name: 'Острый панкреатит', ids: ['bisap', 'atlanta', 'marshall'], shared: ['age', 'urea', 'creatinine', 'pfRatio'] },
        ischemia: { name: 'Хроническая ишемия нижних конечностей', ids: ['chronic', 'wifi'], shared: ['side'] },
        acuteIschemia: { name: 'Острая ишемия нижней конечности', ids: ['acute', 'rutherford'], shared: ['side'], fields: { acute: { side: ['rightArm', 'leftArm'] } } },
        burns: {
            name: 'Ожоговая травма у взрослых', ids: ['burnArea', 'burns'], shared: ['age', 'weight', 'area'],
            derive(id, values, computed, evaluations) {
                if (id === 'burns' && computed.area == null) computed.area = evaluations.get('burnArea')?.result.transfer?.area || undefined;
            }
        },
        childBurns: { name: 'Ожоговая травма у детей', ids: ['lundBrowder'] },
        af: {
            name: 'Фибрилляция предсердий', ids: ['cha', 'hasBled'], shared: ['age', 'sex'],
            labels: { 'hasBled.stroke': 'Инсульт в анамнезе (HAS‑BLED)' }
        },
        stroke: { name: 'Инсульт', ids: ['nihss', 'mrs'] },
        pe: { name: 'Подозрение на ТЭЛА', ids: ['wellsPe', 'dDimer'] },
        dvt: { name: 'Подозрение на ТГВ', ids: ['wellsDvt', 'dDimer'] },
        perioperative: { name: 'Предоперационная оценка', ids: ['caprini', 'rcri'], shared: ['age', 'bmi', 'creatinine'] },
        oxygenation: {
            name: 'Дыхательная недостаточность и органная дисфункция', ids: ['pf', 'sofa'], shared: ['pao2', 'fio2', 'pfRatio'],
            derive(id, values, computed, evaluations) {
                if (id === 'sofa' && computed.pfRatio == null && evaluations.get('pf')?.result.transfer) {
                    computed.pfRatio = 100 * values.pao2 / values.fio2;
                }
            }
        },
        criticalCare: { name: 'Седация и делирий в ОРИТ', ids: ['rass', 'camIcu'], shared: ['rass'] },
        hemorrhoids: { name: 'Геморрой и тромбоз геморроидальных узлов', ids: ['hemorrhoids', 'thrombosis'] }
    };

    const included = new Set(Object.values(groups).flatMap(group => group.ids));
    for (const [id, tool] of Object.entries(tools)) {
        if (!included.has(id)) groups[id] = { name: tool.name, ids: [id] };
    }

    return Object.fromEntries(Object.entries(groups).map(([id, group]) => {
        const byTool = new Map();
        const shared = new Set(group.shared || []);
        const uses = new Map();
        for (const toolId of group.ids) {
            const map = new Map();
            for (const [key, field] of Object.entries(tools[toolId].fields)) {
                const combined = group.ids.length === 1 || shared.has(key) ? key : `${toolId}.${key}`;
                map.set(key, combined);
                if (!uses.has(combined)) uses.set(combined, []);
                const excluded = group.fields?.[toolId]?.[key];
                const displayed = { ...field, importKey: key, label: group.labels?.[combined] || field.label };
                if (excluded) {
                    const kind = field.checks ? 'checks' : 'options';
                    displayed[kind] = Object.fromEntries(Object.entries(field[kind]).filter(([option]) => !excluded.includes(option)));
                }
                uses.get(combined).push({ toolId, original: key, field: displayed });
            }
            byTool.set(toolId, map);
        }

        function inputs(toolId, values) {
            return Object.fromEntries([...byTool.get(toolId)].map(([key, combined]) => [key, values[combined]]));
        }

        const firstKeys = [...shared].filter(key => uses.has(key));
        const fields = Object.fromEntries([...firstKeys, ...[...uses.keys()].filter(key => !shared.has(key))].map(key => {
            const entries = uses.get(key);
            const [entry] = entries;
            const field = { ...entry.field };
            if (entries.some(item => item.field.show)) {
                field.show = values => entries.some(item => !item.field.show || item.field.show(inputs(item.toolId, values)));
            }
            return [key, field];
        }));

        return [id, { name: group.name, ids: group.ids, fields, hasPediatric: group.ids.some(toolId => tools[toolId].pediatric),
            evaluate(values, underage) {
                const evaluations = new Map();
                for (const toolId of group.ids) {
                    const tool = tools[toolId];
                    const active = !underage || tool.pediatric;
                    const valuesForTool = inputs(toolId, values);
                    group.derive?.(toolId, values, valuesForTool, evaluations);
                    const result = active ? tool.calculate(valuesForTool, tool.fields)
                        : { message: 'Эта шкала предназначена для взрослых пациентов.' };
                    evaluations.set(toolId, { id: toolId, tool, result, values: valuesForTool });
                }
                return [...evaluations.values()];
            }
        }];
    }));
});
