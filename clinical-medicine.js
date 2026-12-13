(function (factory) {
    'use strict';
    if (typeof module !== 'undefined') module.exports = factory;
    else (globalThis.FillBARSClinicalFactories ||= []).push(factory);
})(({ choice, number, note, positive, incomplete, has, source, score, pressure }) => {

    const admission = 'Приёмное отделение и ОРИТ';
    const age = number('Возраст, лет', 18, 130, 1);
    const creatinine = number('Креатинин, мкмоль/л', 1, 2000);
    const pulse = number('Пульс, в минуту', 1, 300, 1);
    const wells = source('NICE NG158 · таблицы Wells', 'https://www.nice.org.uk/guidance/ng158/chapter/recommendations');
    const af = source('ESC/EACTS · фибрилляция предсердий, 2024', 'https://doi.org/10.1093/eurheartj/ehae176');
    const acc = source('ACC/AHA/ACCP/HRS · фибрилляция предсердий, 2023', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC11104284/');
    const neuro = source('NINDS · форма и инструкции NIHSS', 'https://www.ninds.nih.gov/health-information/stroke/assess-and-treat/nih-stroke-scale');
    const camSource = source('Vanderbilt · алгоритм CAM-ICU', 'https://www.icudelirium.org/medical-professionals/delirium/monitoring-delirium-in-the-icu');
    const rassi = { 4: 'Буйный, непосредственная опасность', 3: 'Крайне возбуждён, агрессивен или тянет трубки', 2: 'Возбуждён, частые бесцельные движения',
        1: 'Беспокоен, движения неагрессивны', 0: 'Бодрствует, спокоен', '-1': 'Сонлив, зрительный контакт на голос дольше 10 с',
        '-2': 'Краткий зрительный контакт на голос, менее 10 с', '-3': 'Движение или открывание глаз на голос без зрительного контакта',
        '-4': 'Реакция только на физическую стимуляцию', '-5': 'Нет реакции на голос и физическую стимуляцию' };
    const rassOptions = Object.fromEntries([...Array(10)].map((_, index) => {
        const n = 4 - index;
        return [String(n), `${n > 0 ? '+' : ''}${n} · ${rassi[n]}`];
    }));
    const booleanFields = entries => Object.fromEntries(entries.map(([key, label]) => [key, choice(label)]));
    const points = (v, entries) => entries.map(([key, label, value = 1]) => [label, positive(v[key]) ? value : 0]);
    const pe = [['dvtSigns', 'Клинические признаки ТГВ', 3], ['alternative', 'ТЭЛА вероятнее альтернативного диагноза', 3],
        ['immob', 'Иммобилизация ≥3 суток или операция за 4 недели', 1.5], ['history', 'ТГВ или ТЭЛА в анамнезе', 1.5],
        ['hemoptysis', 'Кровохарканье'], ['cancer', 'Текущее лечение опухоли, лечение за 6 месяцев или паллиативная помощь']];
    const dvt = [['cancer', 'Активный рак, лечение за 6 месяцев или паллиативная помощь'], ['immob', 'Парез, паралич или гипсовая иммобилизация ноги'],
        ['bed', 'Постельный режим ≥3 суток или большая операция под общей/регионарной анестезией за 12 недель'], ['tenderness', 'Болезненность по ходу глубоких вен'],
        ['wholeLeg', 'Отёк всей ноги'], ['calf', 'Голень больше на ≥3 см на уровне 10 см ниже бугристости большеберцовой кости'],
        ['edema', 'Ямочный отёк только симптомной ноги'], ['collateral', 'Поверхностные коллатеральные вены без варикоза'],
        ['prior', 'Подтверждённый ТГВ в анамнезе'], ['alternative', 'Альтернативный диагноз не менее вероятен', -2]];
    const gbs = [['melena', 'Мелена'], ['syncope', 'Обморок', 2], ['liverDisease', 'Болезнь печени', 2], ['heartFailure', 'Сердечная недостаточность', 2]];
    const cha = [['heartFailure', 'Сердечная недостаточность или дисфункция ЛЖ'], ['hypertension', 'Артериальная гипертензия'], ['diabetes', 'Сахарный диабет'],
        ['stroke', 'Инсульт, ТИА или системная эмболия в анамнезе', 2], ['vascular', 'Сосудистое заболевание']];
    const bleed = [['renal', 'Диализ, трансплантация почки или креатинин >200 мкмоль/л'],
        ['hepatic', 'Цирроз либо билирубин >2 ВГН вместе с АСТ/АЛТ/ЩФ >3 ВГН'], ['stroke', 'Инсульт в анамнезе'], ['bleeding', 'Кровотечение или предрасположенность'],
        ['inr', 'Лабильное МНО при АВК (TTR <60%)'], ['drugs', 'Антиагреганты или НПВП'], ['alcohol', 'Алкоголь ≥8 ед. в неделю']];
    const motor = { 0: 'Удерживает', 1: 'Дрейф без падения на опору', 2: 'Некоторое усилие против силы тяжести', 3: 'Нет усилия против силы тяжести', 4: 'Нет движений', U: 'Невозможно оценить (ампутация или анкилоз)' };
    const nihssFields = {
        loc: choice('1a · Уровень бодрствования', { 0: 'Бодрствует', 1: 'Реагирует на слабую стимуляцию', 2: 'Требуется повторная или сильная стимуляция', 3: 'Только рефлекторная реакция или реакции нет' }),
        questions: choice('1b · Возраст и текущий месяц', { 0: 'Оба ответа верны', 1: 'Один ответ верен', 2: 'Оба ответа неверны' }),
        commands: choice('1c · Две команды (глаза, кисть)', { 0: 'Выполняет обе', 1: 'Выполняет одну', 2: 'Ни одной' }),
        gaze: choice('2 · Горизонтальный взор', { 0: 'Норма', 1: 'Частичный парез взора', 2: 'Фиксированная девиация или полный парез' }),
        visual: choice('3 · Поля зрения', { 0: 'Норма', 1: 'Частичная гемианопсия', 2: 'Полная гемианопсия', 3: 'Двусторонняя гемианопсия / слепота' }),
        facial: choice('4 · Мимика', { 0: 'Симметрична', 1: 'Лёгкая асимметрия', 2: 'Частичный паралич', 3: 'Полный паралич' }),
        leftArm: choice('5a · Левая рука, 10 секунд', motor), rightArm: choice('5b · Правая рука, 10 секунд', motor),
        leftLeg: choice('6a · Левая нога, 5 секунд', motor), rightLeg: choice('6b · Правая нога, 5 секунд', motor),
        ataxia: choice('7 · Атаксия конечностей', { 0: 'Нет', 1: 'В одной конечности', 2: 'В двух конечностях', U: 'Невозможно оценить (ампутация или анкилоз)' }),
        sensation: choice('8 · Чувствительность', { 0: 'Норма', 1: 'Лёгкое или умеренное снижение', 2: 'Тяжёлая потеря' }),
        language: choice('9 · Речь и понимание', { 0: 'Норма', 1: 'Лёгкая или умеренная афазия', 2: 'Тяжёлая афазия', 3: 'Мутизм или глобальная афазия' }),
        articulation: choice('10 · Дизартрия', { 0: 'Нет', 1: 'Лёгкая или умеренная', 2: 'Тяжёлая', U: 'Интубация или другая физическая преграда' }),
        extinction: choice('11 · Игнорирование', { 0: 'Нет', 1: 'Угасание в одной модальности', 2: 'Выраженное игнорирование или угасание в нескольких модальностях' })
    };
    const rankin = { 0: 'Симптомов нет', 1: 'Симптомы есть, обычная деятельность сохранена', 2: 'Не все прежние занятия доступны, самостоятельно справляется со своими делами',
        3: 'Требуется некоторая помощь, ходит самостоятельно', 4: 'Не ходит самостоятельно и нуждается в помощи в повседневных делах',
        5: 'Прикован к постели, требуется постоянный уход', 6: 'Смерть' };

    return {
        wellsPe: {
            name: 'Подозрение на ТЭЛА — Wells', group: admission, method: 'Двухуровневая шкала Wells для ТЭЛА', source: wells,
            guide: ['Суммируются семь признаков. Клинические признаки ТГВ и более вероятная ТЭЛА дают по 3 балла. Пульс >100, иммобилизация/недавняя операция и ВТЭО в анамнезе — по 1,5. Кровохарканье и опухоль — по 1.'],
            related: [{ id: 'dDimer', label: 'Возрастной порог D‑димера' }, { id: 'wellsDvt', label: 'Wells для ТГВ' }],
            fields: { pulse, ...booleanFields(pe) },
            calculate(v, fields) {
                const keys = Object.keys(fields);
                if (!has(v, keys)) return incomplete(...keys);
                return score('Wells для ТЭЛА', 12.5, [['Пульс >100', v.pulse > 100 ? 1.5 : 0], ...points(v, pe)], total => total > 4 ? 'ТЭЛА вероятна' : 'ТЭЛА маловероятна');
            }
        },
        wellsDvt: {
            name: 'Подозрение на ТГВ — Wells', group: admission, method: 'Двухуровневая шкала Wells для ТГВ', source: wells,
            guide: ['Девять признаков дают по 1 баллу. Равноценный альтернативный диагноз уменьшает сумму на 2. ТГВ вероятен при сумме от 2 баллов.'],
            related: [{ id: 'dDimer', label: 'Возрастной порог D‑димера' }, { id: 'wellsPe', label: 'Wells для ТЭЛА' }],
            fields: booleanFields(dvt),
            calculate(v, fields) {
                const keys = Object.keys(fields);
                if (!has(v, keys)) return incomplete(...keys);
                return score('Wells для ТГВ', 9, points(v, dvt), total => total >= 2 ? 'ТГВ вероятен' : 'ТГВ маловероятен');
            }
        },
        dDimer: {
            name: 'D‑димер — возрастной порог', group: admission, method: 'Возрастная поправка для количественного анализа FEU',
            source: source('ADJUST‑PE · валидация возрастного порога', 'https://doi.org/10.1001/jama.2014.2135'), additionalSource: wells,
            guide: ['При стандартном пороге 500 нг/мл FEU до 50 лет включительно используется 500. После 50 лет порог равен возрасту × 10 нг/мл FEU. Вводите результат в тех же единицах.'],
            related: [{ id: 'wellsPe', label: 'Wells для ТЭЛА' }, { id: 'wellsDvt', label: 'Wells для ТГВ' }],
            fields: { age, dDimerFeu: number('D‑димер, нг/мл FEU', 0, 1000000) },
            calculate(v) {
                if (!has(v, ['age'])) return incomplete('age');
                const threshold = Math.max(500, v.age * 10);
                return note(`Возрастной порог D‑димера: ${threshold} нг/мл FEU.`, v.dDimerFeu == null ? '' : `Результат ${v.dDimerFeu} нг/мл FEU ${v.dDimerFeu < threshold ? 'ниже порога' : 'на уровне порога или выше'}.`);
            }
        },
        blatchford: {
            name: 'Кровотечение из верхних отделов ЖКТ — Glasgow–Blatchford', group: admission, method: 'Glasgow–Blatchford Score · до эндоскопии',
            source: source('ESGE · стратификация риска', 'https://doi.org/10.1055/a-1369-5274'),
            additionalSource: source('Таблица баллов Glasgow–Blatchford', 'https://bmjopengastro.bmj.com/content/bmjgast/10/1/e001008/DC1/embed/inline-supplementary-material-1.pdf'),
            guide: ['Учитываются мочевина, гемоглобин с порогами по полу, систолическое давление, пульс, мелена, обморок, болезнь печени и сердечная недостаточность. По ESGE 0–1 балл соответствует очень низкому риску.'],
            fields: { sex: choice('Пол', { male: 'Мужской', female: 'Женский' }), urea: number('Мочевина крови, ммоль/л', 0.1, 150), hemoglobin: number('Гемоглобин, г/л', 1, 250), systolic: pressure, pulse, ...booleanFields(gbs) },
            calculate(v, fields) {
                const keys = Object.keys(fields);
                if (!has(v, keys)) return incomplete(...keys);
                const hb = v.hemoglobin < 100 ? 6 : v.sex === 'male' ? (v.hemoglobin < 120 ? 3 : +(v.hemoglobin < 130)) : +(v.hemoglobin < 120);
                const urea = v.urea >= 25 ? 6 : v.urea >= 10 ? 4 : v.urea >= 8 ? 3 : v.urea >= 6.5 ? 2 : 0;
                return score('Glasgow–Blatchford', 23, [['Мочевина', urea], ['Гемоглобин', hb], ['САД', v.systolic < 90 ? 3 : v.systolic < 100 ? 2 : +(v.systolic < 110)],
                    ['Пульс ≥100', +(v.pulse >= 100)], ...points(v, gbs)], total => total <= 1 ? 'очень низкий риск' : 'выше порога очень низкого риска');
            }
        },
        aki: {
            name: 'Острое повреждение почек — KDIGO', group: 'Почки', method: 'KDIGO 2012 · стадия ОПП у взрослых',
            source: source('KDIGO · руководство и таблица стадий', 'https://kdigo.org/guidelines/acute-kidney-injury/'),
            guide: ['Оцените прирост креатинина за 48 часов, кратность роста за 7 дней, диурез и начало заместительной почечной терапии по поводу ОПП. При расхождении берётся наиболее высокая подтверждённая стадия.',
                'Диурез <0,5 мл/кг/ч за 6–<12 ч соответствует I стадии, от 12 ч — II. Диурез <0,3 за ≥24 ч, анурия ≥12 ч или начало ЗПТ при ОПП соответствуют III стадии.'],
            fields: { creatinine, creatinine48: number('Предыдущее значение креатинина в пределах 48 ч, мкмоль/л', 1, 2000),
                baseline7: number('Исходный креатинин, с которым подтверждён рост за 7 суток, мкмоль/л', 1, 2000),
                urineRate: number('Диурез за непрерывный интервал, мл/кг/ч', 0, 50), urineHours: number('Длительность этого интервала, ч', 0.1, 168),
                rrt: choice('Начата заместительная почечная терапия по поводу ОПП') },
            calculate(v) {
                const hasCreatinine = v.creatinine != null && (v.creatinine48 != null || v.baseline7 != null);
                const hasUrine = has(v, ['urineRate', 'urineHours']);
                const acuteRise = has(v, ['creatinine', 'creatinine48']) && v.creatinine - v.creatinine48 >= 26.5;
                const ratio = has(v, ['creatinine', 'baseline7']) ? v.creatinine / v.baseline7 : 0;
                const renal = hasCreatinine ? (ratio >= 3 || v.creatinine >= 353.6 && (acuteRise || ratio >= 1.5) ? 3 : ratio >= 2 ? 2 : ratio >= 1.5 || acuteRise ? 1 : 0) : 0;
                const urine = hasUrine ? (v.urineRate === 0 && v.urineHours >= 12 || v.urineRate < 0.3 && v.urineHours >= 24 ? 3
                    : v.urineRate < 0.5 && v.urineHours >= 12 ? 2 : v.urineRate < 0.5 && v.urineHours >= 6 ? 1 : 0) : 0;
                const stage = Math.max(renal, urine, positive(v.rrt) ? 3 : 0);
                if (!stage) return { message: hasCreatinine || hasUrine ? 'По введённым данным критерии ОПП не выполнены. Проверьте полноту измерений.'
                    : 'Введите пару значений креатинина или данные диуреза за известный интервал.' };
                return note(`ОПП по KDIGO: стадия ${stage}.`, [renal && `по креатинину — ${renal}`, urine && `по диурезу — ${urine}`, positive(v.rrt) && 'начата ЗПТ'].filter(Boolean).join(', '));
            }
        },
        cha: {
            name: 'Фибрилляция предсердий — CHA₂DS₂‑VA / VASc', group: 'Кардиология', method: 'Оценка риска тромбоэмболии при ФП', source: af, additionalSource: acc,
            guide: ['По 1 баллу за сердечную недостаточность, АГ, диабет, сосудистое заболевание и возраст 65–74 года. По 2 балла за возраст ≥75 и перенесённый инсульт, ТИА или системную эмболию. CHA₂DS₂‑VASc добавляет 1 балл за женский пол. ESC 2024 использует CHA₂DS₂‑VA.'],
            related: [{ id: 'hasBled', label: 'HAS‑BLED' }], fields: { age, sex: choice('Пол для CHA₂DS₂‑VASc', { male: 'Мужской', female: 'Женский' }), ...booleanFields(cha) },
            calculate(v) {
                const required = ['age', ...cha.map(([key]) => key)];
                if (!has(v, required)) return incomplete(...required);
                const values = [['Возраст', v.age >= 75 ? 2 : +(v.age >= 65)], ...points(v, cha)];
                const total = values.reduce((sum, [, value]) => sum + value, 0);
                return note(`CHA₂DS₂‑VA: ${total}/8.${v.sex ? ` CHA₂DS₂‑VASc: ${total + +(v.sex === 'female')}/9.` : ''}`,
                    values.filter(([, value]) => value).map(([label, value]) => `${label} +${value}`).join(', '));
            }
        },
        hasBled: {
            name: 'Фибрилляция предсердий — HAS‑BLED', group: 'Кардиология', method: 'Риск кровотечения · версия ACC/AHA 2023', source: acc,
            guide: ['В сумму входят САД >160, возраст ≥65, нарушения функции почек и печени, инсульт, кровотечения, лабильное МНО, лекарства и алкоголь. Каждый критерий даёт 1 балл. Сумма от 3 обозначает повышенный риск кровотечения.'],
            related: [{ id: 'cha', label: 'CHA₂DS₂‑VA / VASc' }], fields: { age, systolic: pressure, ...booleanFields(bleed) },
            calculate(v, fields) {
                const keys = Object.keys(fields);
                if (!has(v, keys)) return incomplete(...keys);
                return score('HAS‑BLED', 9, [['Возраст', +(v.age >= 65)], ['САД', +(v.systolic > 160)], ...points(v, bleed)], total => total >= 3 ? 'высокий риск кровотечения' : 'менее 3 баллов');
            }
        },
        nihss: {
            name: 'Инсульт — NIHSS', group: 'Неврология', method: 'NIH Stroke Scale', source: neuro,
            guide: ['Оцените все пункты в установленном порядке по инструкции NINDS. Внесите фактическую реакцию пациента. Если выбран пункт, который невозможно оценить, карточка перечислит такие пункты.'],
            related: [{ id: 'mrs', label: 'Модифицированная шкала Рэнкина' }], fields: nihssFields,
            calculate(v) {
                const keys = Object.keys(nihssFields);
                if (!has(v, keys)) return incomplete(...keys);
                const unavailable = keys.filter(key => v[key] === 'U');
                if (unavailable.length) return { message: `Не оценены: ${unavailable.map(key => nihssFields[key].label).join(', ')}. Запишите оценки по пунктам.` };
                return score('NIHSS', 42, keys.map(key => [nihssFields[key].label, +v[key]]));
            }
        },
        mrs: {
            name: 'Инсульт — модифицированная шкала Рэнкина', group: 'Неврология', method: 'Modified Rankin Scale · mRS',
            source: source('NIH Common Data Elements · mRS', 'https://cde.nlm.nih.gov/formView?tinyId=QJOdA1NHsm'),
            guide: ['Выберите уровень функциональной самостоятельности на дату оценки. Диапазон от 0 (без симптомов) до 6 (смерть).'],
            related: [{ id: 'nihss', label: 'NIHSS' }], fields: { status: choice('Функциональное состояние', rankin) },
            calculate(v) { return has(v, ['status']) ? note(`mRS: ${v.status}/6.`, rankin[v.status]) : incomplete('status'); }
        },
        sofa: {
            name: 'SOFA — органная дисфункция', group: admission, method: 'Классическая SOFA · версия Sepsis‑3',
            source: source('Sepsis‑3 · таблица SOFA', 'https://doi.org/10.1001/jama.2016.0287'),
            guide: ['Шесть систем оцениваются от 0 до 4 баллов. Используйте худшие значения за выбранный 24‑часовой интервал. Для почек берётся более высокий балл по креатинину или диурезу.', 'Для FiO₂, вазоактивной поддержки и уровня сознания сверяйте условия измерения. В карточке используется классическая версия шкалы.'],
            related: [{ id: 'pf', label: 'Рассчитать PaO₂/FiO₂' }, { id: 'aki', label: 'ОПП по KDIGO' }],
            fields: { pfRatio: number('PaO₂/FiO₂, мм рт. ст.', 1, 1000), supported: choice('Респираторная поддержка'), platelets: number('Тромбоциты, × 10⁹/л', 0, 1000),
                bilirubin: number('Общий билирубин, мкмоль/л', 0, 1500), cv: choice('Гемодинамика и вазоактивная поддержка, мкг/кг/мин', {
                    0: 'Среднее АД ≥70 мм рт. ст., без вазоактивной поддержки', 1: 'Среднее АД <70 мм рт. ст., без вазоактивной поддержки',
                    2: 'Допамин ≤5 или добутамин в любой дозе', 3: 'Допамин >5–15 или адреналин/норадреналин ≤0,1',
                    4: 'Допамин >15 или адреналин/норадреналин >0,1' }),
                gcs: number('Результат ШКГ из БАРС', 3, 15, 1), creatinine, urine24: number('Диурез за 24 ч, мл', 0, 30000) },
            calculate(v, fields) {
                const keys = Object.keys(fields).filter(key => key !== 'urine24');
                if (!has(v, keys)) return incomplete(...keys);
                const pf = v.pfRatio;
                const cr = v.creatinine / 88.4;
                const bili = v.bilirubin / 17.1;
                const resp = positive(v.supported) && pf < 100 ? 4 : positive(v.supported) && pf < 200 ? 3 : pf < 300 ? 2 : +(pf < 400);
                const renal = cr >= 5 || v.urine24 < 200 ? 4 : cr >= 3.5 || v.urine24 < 500 ? 3 : cr >= 2 ? 2 : +(cr >= 1.2);
                return score('SOFA', 24, [['Дыхание', resp], ['Тромбоциты', v.platelets < 20 ? 4 : v.platelets < 50 ? 3 : v.platelets < 100 ? 2 : +(v.platelets < 150)],
                    ['Печень', bili >= 12 ? 4 : bili >= 6 ? 3 : bili >= 2 ? 2 : +(bili >= 1.2)], ['Кровообращение', +v.cv],
                    ['ЦНС', v.gcs < 6 ? 4 : v.gcs < 10 ? 3 : v.gcs < 13 ? 2 : +(v.gcs < 15)], ['Почки', renal]]);
            }
        },
        rass: {
            name: 'ОРИТ — RASS', group: admission, method: 'Richmond Agitation–Sedation Scale',
            source: source('Sessler и соавт. · оригинальная шкала', 'https://pubmed.ncbi.nlm.nih.gov/12421743/'),
            guide: ['Оцените поведение, затем реакцию на голос и при необходимости на физическую стимуляцию. 0 — спокойное бодрствование. Положительные значения описывают возбуждение, отрицательные — глубину седации.'],
            related: [{ id: 'camIcu', label: 'CAM‑ICU' }], fields: { rass: choice('Наблюдаемая реакция', rassOptions) },
            calculate(v) { return has(v, ['rass']) ? { ...note(`RASS: ${rassOptions[v.rass]}.`), transfer: { rass: v.rass } } : incomplete('rass'); }
        },
        camIcu: {
            name: 'ОРИТ — CAM‑ICU', group: admission, method: 'CAM‑ICU · алгоритм оценки делирия', source: camSource,
            guide: ['Положительный результат требует наличия острого изменения или колебаний состояния, невнимательности и хотя бы одного из двух признаков: изменённый уровень сознания или дезорганизованное мышление.',
                'При RASS −4 или −5 оценку откладывают. Порог невнимательности — более двух ошибок. Для дезорганизации мышления — более одной ошибки суммарно по вопросам и команде.'],
            related: [{ id: 'rass', label: 'Определить RASS' }],
            fields: { rass: choice('Текущий RASS', rassOptions), acute: choice('Острое изменение или колебания состояния'), attention: number('Ошибки при проверке внимания', 0, 10, 1),
                thinking: number('Ошибки в вопросах и выполнении команды', 0, 5, 1) },
            calculate(v) {
                if (!has(v, ['rass'])) return incomplete('rass');
                if (+v.rass <= -4) return { message: 'CAM‑ICU сейчас не оценивается при RASS −4 или −5.' };
                if (!has(v, ['acute'])) return incomplete('acute');
                if (!positive(v.acute)) return note('CAM‑ICU: отрицательный.');
                if (!has(v, ['attention'])) return incomplete('attention');
                if (v.attention <= 2) return note('CAM‑ICU: отрицательный.');
                if (+v.rass !== 0) return note('CAM‑ICU: положительный.');
                if (!has(v, ['thinking'])) return incomplete('thinking');
                return note(`CAM‑ICU: ${v.thinking > 1 ? 'положительный' : 'отрицательный'}.`);
            }
        }
    };
});
