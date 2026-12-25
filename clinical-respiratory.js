(function (factory) {
    'use strict';
    if (typeof module !== 'undefined') module.exports = factory;
    else (globalThis.FillBARSClinicalFactories ||= []).push(factory);
})(({ choice, number, note, positive, incomplete, has, source, score, pressure }) => {

    const age = number('Возраст, лет', 18, 130, 1);
    const respiratory = number('ЧДД, в минуту', 1, 120, 1);
    const pulse = number('Пульс, в минуту', 1, 300, 1);
    const temperature = number('Температура, °C', 25, 45);
    const saturation = number('SpO₂, %', 1, 100);
    const pao2 = number('PaO₂, мм рт. ст.', 1, 800);
    const fio2 = number('FiO₂, %', 21, 100);
    const confusion = choice('Острое нарушение сознания или дезориентация');
    const lungGroup = 'Пневмония';
    const ats = source('ATS/IDSA · 2019', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6812437/');
    const lowPressure = (v, threshold) => v.systolic < threshold;
    const tempPoints = value => value <= 35 ? 3 : value <= 36 ? 1 : value <= 38 ? 0 : value <= 39 ? 1 : 2;

    return {
        psi: {
            name: 'Пневмония — PSI / PORT', group: lungGroup, method: 'Pneumonia Severity Index',
            source: source('Fine и соавт. · оригинальная шкала PSI/PORT', 'https://doi.org/10.1056/NEJM199701233360402'), additionalSource: ats,
            guide: ['Класс I выделяется по возрасту ≤50 лет, сопутствующим заболеваниям и показателям осмотра. Остальные классы определяются по сумме возраста с поправкой на пол и баллов за заболевания, осмотр, лабораторию и плевральный выпот.',
                'Классы II–V соответствуют суммам ≤70, 71–90, 91–130 и >130. Введите SpO₂ или PaO₂. Для оценки гипоксемии достаточно одного измерения.'],
            related: [{ id: 'pneumonia', label: 'CRB‑65 / CURB‑65' }, { id: 'smartCop', label: 'SMART‑COP' }],
            fields: { age, sex: choice('Пол', { male: 'Мужской', female: 'Женский' }), institution: choice('Проживание в учреждении длительного ухода'),
                malignancy: choice('Активное злокачественное новообразование'), liverDisease: choice('Хроническое заболевание печени'),
                heartFailure: choice('Сердечная недостаточность'), stroke: choice('Цереброваскулярное заболевание'), kidneyDisease: choice('Хроническое заболевание почек'),
                confusion, respiratory, systolic: pressure, temperature, pulse, ph: number('pH артериальной крови', 6, 8),
                urea: number('Мочевина крови, ммоль/л', 0.1, 150), sodium: number('Натрий, ммоль/л', 80, 200),
                glucose: number('Глюкоза, ммоль/л', 0.1, 100), hematocrit: number('Гематокрит, %', 1, 80), saturation, pao2, effusion: choice('Плевральный выпот') },
            calculate(v, fields) {
                const initial = ['age', 'malignancy', 'liverDisease', 'heartFailure', 'stroke', 'kidneyDisease', 'confusion', 'respiratory', 'systolic', 'temperature', 'pulse'];
                if (!has(v, initial)) return incomplete(...initial);
                const clinical = [['Новообразование', positive(v.malignancy) ? 30 : 0], ['Болезнь печени', positive(v.liverDisease) ? 20 : 0],
                    ['Сердечная недостаточность', positive(v.heartFailure) ? 10 : 0], ['Цереброваскулярное заболевание', positive(v.stroke) ? 10 : 0],
                    ['Болезнь почек', positive(v.kidneyDisease) ? 10 : 0], ['Нарушение сознания', positive(v.confusion) ? 20 : 0],
                    ['ЧДД', v.respiratory >= 30 ? 20 : 0], ['САД', lowPressure(v, 90) ? 20 : 0],
                    ['Температура', v.temperature < 35 || v.temperature >= 40 ? 15 : 0], ['Пульс', v.pulse >= 125 ? 10 : 0]];
                if (v.age <= 50 && !clinical.some(([, points]) => points)) return note('PSI / PORT, класс I.', 'Выполнены критерии первого этапа.');
                const required = Object.keys(fields).filter(key => key !== 'saturation' && key !== 'pao2');
                if (!has(v, required) || v.saturation == null && v.pao2 == null) {
                    return incomplete(...required, ...(v.saturation == null && v.pao2 == null ? ['saturation', 'pao2'] : []));
                }
                const points = [['Возраст с поправкой на пол', v.age - (v.sex === 'female' ? 10 : 0)], ['Длительный уход', positive(v.institution) ? 10 : 0], ...clinical,
                    ['pH', v.ph < 7.35 ? 30 : 0], ['Мочевина', 2.8 * v.urea >= 30 ? 20 : 0], ['Натрий', v.sodium < 130 ? 20 : 0],
                    ['Глюкоза', v.glucose >= 13.9 ? 10 : 0], ['Гематокрит', v.hematocrit < 30 ? 10 : 0],
                    ['Гипоксемия', v.saturation < 90 || v.pao2 < 60 ? 10 : 0], ['Выпот', positive(v.effusion) ? 10 : 0]];
                const total = points.reduce((sum, [, value]) => sum + value, 0);
                return note(`PSI / PORT: ${total} баллов, класс ${total <= 70 ? 'II' : total <= 90 ? 'III' : total <= 130 ? 'IV' : 'V'}.`,
                    points.filter(([, value]) => value).map(([label, value]) => `${label} ${value}`).join(', '));
            }
        },
        smartCop: {
            name: 'Пневмония — SMART‑COP', group: lungGroup, method: 'Риск потребности в интенсивной поддержке',
            source: source('Charles и соавт. · оригинальная шкала', 'https://pubmed.ncbi.nlm.nih.gov/18558884/'),
            guide: ['Суммируются восемь критериев, максимум 11 баллов. Возраст влияет на пороги ЧДД и оксигенации. Для оксигенации достаточно доступного SpO₂ или PaO₂. При известной FiO₂ также учитывается PaO₂/FiO₂.',
                '0–2 балла — низкий риск потребности в интенсивной респираторной или вазопрессорной поддержке, 3–4 — умеренный, 5–6 — высокий, ≥7 — очень высокий.'],
            related: [{ id: 'severePneumonia', label: 'Критерии АТО/АОИБ' }, { id: 'psi', label: 'PSI / PORT' }],
            fields: { age, systolic: pressure, multilobar: choice('Мультилобарная инфильтрация'), albumin: number('Альбумин, г/л', 1, 90),
                respiratory, pulse, confusion, saturation, pao2, fio2, ph: number('pH артериальной крови', 6, 8) },
            calculate(v, fields) {
                const required = Object.keys(fields).filter(key => !['saturation', 'pao2', 'fio2'].includes(key));
                if (!has(v, required) || v.saturation == null && v.pao2 == null) {
                    return incomplete(...required, ...(v.saturation == null && v.pao2 == null ? ['saturation', 'pao2'] : []));
                }
                const young = v.age <= 50;
                const oxygen = v.saturation <= (young ? 93 : 90) || v.pao2 < (young ? 70 : 60)
                    || v.pao2 != null && v.fio2 != null && 100 * v.pao2 / v.fio2 < (young ? 333 : 250);
                return score('SMART‑COP', 11, [['САД <90', lowPressure(v, 90) ? 2 : 0], ['Мультилобарная инфильтрация', +positive(v.multilobar)],
                    ['Альбумин <35', +(v.albumin < 35)], ['ЧДД', +(v.respiratory >= (young ? 25 : 30))], ['Пульс ≥125', +(v.pulse >= 125)],
                    ['Нарушение сознания', +positive(v.confusion)], ['Гипоксемия', oxygen ? 2 : 0], ['pH <7,35', v.ph < 7.35 ? 2 : 0]],
                    total => total <= 2 ? 'низкий риск' : total <= 4 ? 'умеренный риск' : total <= 6 ? 'высокий риск' : 'очень высокий риск');
            }
        },
        news2: {
            name: 'NEWS2 — раннее выявление ухудшения', group: 'Приёмное отделение и ОРИТ', method: 'National Early Warning Score 2',
            source: source('Royal College of Physicians · NEWS2', 'https://www.rcp.ac.uk/resources/national-early-warning-score-news-2/'),
            guide: ['В сумму входят ЧДД, SpO₂, кислород, систолическое давление, пульс, сознание и температура. При кислородотерапии добавляются 2 балла.',
                'Шкала SpO₂ 2 применяется по решению клинициста при подтверждённой гиперкапнической дыхательной недостаточности и целевом диапазоне 88–92%. Итог 5–6 или один показатель в 3 балла требуют отдельного внимания по протоколу наблюдения.'],
            fields: { respiratory, saturation, oxygen: choice('Дополнительный кислород'), scale: choice('Шкала SpO₂', { one: '1 · стандартная', two: '2 · целевая SpO₂ 88–92%' }),
                systolic: pressure, pulse, mental: choice('Сознание', { alert: 'В сознании', cvpu: 'Новая спутанность, реакция только на голос/боль либо отсутствие реакции' }), temperature },
            calculate(v, fields) {
                const keys = Object.keys(fields);
                if (!has(v, keys)) return incomplete(...keys);
                const spo = v.saturation;
                const oxygen = positive(v.oxygen);
                const spoPoints = v.scale === 'one' ? (spo <= 91 ? 3 : spo <= 93 ? 2 : spo <= 95 ? 1 : 0)
                    : spo <= 83 ? 3 : spo <= 85 ? 2 : spo <= 87 ? 1 : spo <= 92 || !oxygen ? 0 : spo <= 94 ? 1 : spo <= 96 ? 2 : 3;
                const rr = v.respiratory;
                const sbp = v.systolic;
                const hr = v.pulse;
                return score('NEWS2', 20, [['ЧДД', rr <= 8 ? 3 : rr <= 11 ? 1 : rr <= 20 ? 0 : rr <= 24 ? 2 : 3], ['SpO₂', spoPoints],
                    ['Дополнительный кислород', oxygen ? 2 : 0], ['САД', sbp <= 90 ? 3 : sbp <= 100 ? 2 : sbp <= 110 ? 1 : sbp < 220 ? 0 : 3],
                    ['Пульс', hr <= 40 ? 3 : hr <= 50 ? 1 : hr <= 90 ? 0 : hr <= 110 ? 1 : hr <= 130 ? 2 : 3],
                    ['Сознание', v.mental === 'alert' ? 0 : 3], ['Температура', tempPoints(v.temperature)] ]);
            }
        },
        pf: {
            name: 'Оксигенация — PaO₂/FiO₂', group: 'Приёмное отделение и ОРИТ', method: 'Отношение PaO₂ к доле кислорода',
            source: source('Глобальное определение ОРДС · 2024', 'https://doi.org/10.1164/rccm.202303-0558WS'),
            guide: ['PaO₂ в мм рт. ст. делится на FiO₂ в долях единицы. В форме FiO₂ вводится в процентах. Для расчёта используйте показатели, измеренные в одно время.'],
            related: [{ id: 'sofa', label: 'SOFA' }, { id: 'marshall', label: 'Шкала Marshall' }], fields: { pao2, fio2 },
            calculate(v) {
                if (!has(v, ['pao2', 'fio2'])) return incomplete('pao2', 'fio2');
                const ratio = Math.round(1000 * v.pao2 / v.fio2) / 10;
                return { ...note(`PaO₂/FiO₂: ${ratio} мм рт. ст.`, `${v.pao2} ÷ ${v.fio2 / 100}.`), transfer: { pfRatio: ratio } };
            }
        }
    };
});
