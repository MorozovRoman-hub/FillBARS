(function (factory) {
    'use strict';
    if (typeof module !== 'undefined') module.exports = factory;
    else (globalThis.FillBARSClinicalFactories ||= []).push(factory);
})(({ choice, number, note, positive, incomplete, has, source, score, pressure }) => {
    const group = 'Хирургия';
    const age = number('Возраст, лет', 18, 130, 1);
    const creatinine = number('Креатинин, мкмоль/л', 1, 2000);
    const lab = { whiteCells: number('Лейкоциты, × 10⁹/л', 0, 1000), crp: number('СРБ, мг/л', 0, 1000),
        temperature: number('Температура, °C', 25, 45) };
    const tokyo = source('Tokyo Guidelines · 2018, таблицы 1–4', 'https://doi.org/10.1002/jhbp.509');
    const perforation = source('WSES · перфоративная и кровоточащая язва', 'https://doi.org/10.1186/s13017-019-0283-9');
    const burns = source('КР Минздрава РФ · 2024, приложения Г4–Г5', 'https://cr.minzdrav.gov.ru/view-cr/687_3');
    const checks = (label, items) => ({ label, checks: items });
    const done = choice('Критерии проверены', { yes: 'Да' });
    const asaClasses = {
        1: { grade: 'I', points: 0, text: 'Здоровый пациент без системных заболеваний' },
        2: { grade: 'II', points: 1, text: 'Лёгкое системное заболевание без существенных ограничений. Например, хорошо контролируемая гипертензия' },
        3: { grade: 'III', points: 3, text: 'Тяжёлое системное заболевание. Например, плохо контролируемый сахарный диабет' },
        4: { grade: 'IV', points: 5, text: 'Тяжёлое системное заболевание с постоянной угрозой жизни. Например, шок' },
        5: { grade: 'V', points: 7, text: 'Крайне тяжёлое состояние, при котором без операции выживание маловероятно' }
    };
    const asaOptions = Object.fromEntries(Object.entries(asaClasses).map(([key, { grade, points, text }]) =>
        [key, `ASA ${grade} · +${points} к PULP. ${text}`]));
    const sirsCriteria = {
        temperature: 'Температура >38 °C или <36 °C',
        pulse: 'ЧСС >90/мин',
        respiration: 'ЧДД >20/мин или PaCO₂ <32 мм рт. ст.',
        leukocytes: 'Лейкоциты >12 или <4 × 10⁹/л либо палочкоядерные нейтрофилы >10%'
    };
    const organ = { cardiovascular: 'Гипотензия с допамином ≥5 мкг/кг/мин или норадреналином в любой дозе',
        neurological: 'Нарушение сознания', respiratory: 'PaO₂/FiO₂ <300', kidney: 'Олигурия или креатинин >2 мг/дл',
        hepatic: 'МНО >1,5', platelets: 'Тромбоциты <100 × 10⁹/л' };
    const conditions = entries => Object.fromEntries(entries.map(([key, label]) => [key, choice(label)]));
    const selected = (list, options) => (list || []).map(key => options[key]);
    const riskFields = {
        one: { edema: 'Отёк ног', varicose: 'Варикозные вены', pregnancy: 'Беременность или послеродовой период',
            miscarriage: 'Необъяснимые или повторные выкидыши', hormone: 'Контрацептивы или гормональная терапия', sepsis: 'Сепсис за последний месяц',
            lung: 'Тяжёлая болезнь лёгких, в том числе пневмония, за последний месяц', pulmonary: 'Нарушение функции лёгких', infarct: 'Острый инфаркт миокарда',
            heartFailure: 'Сердечная недостаточность за последний месяц', bowel: 'Воспалительное заболевание кишечника', bed: 'Постельный режим у терапевтического пациента' },
        two: { cancer: 'Злокачественное новообразование', prolongedBed: 'Постельный режим >72 часов', cast: 'Иммобилизирующая гипсовая повязка', catheter: 'Центральный венозный доступ' },
        three: { vte: 'ВТЭО в анамнезе', family: 'Семейный анамнез ВТЭО', leiden: 'Фактор V Лейдена', prothrombin: 'Мутация протромбина 20210A',
            lupus: 'Волчаночный антикоагулянт', anticardiolipin: 'Антикардиолипиновые антитела', homocysteine: 'Повышенный гомоцистеин',
            hit: 'Гепарин-индуцированная тромбоцитопения', thrombophilia: 'Другая врождённая или приобретённая тромбофилия' },
        five: { stroke: 'Инсульт за последний месяц', fracture: 'Перелом бедра, таза или ноги', spinal: 'Острое повреждение спинного мозга за последний месяц' }
    };
    const capriniFields = {
        age, bmi: number('ИМТ, кг/м²', 5, 120), surgery: choice('Планируемая операция', { 0: 'Нет балльного критерия операции', 1: 'Малая операция',
            2: 'Артроскопия, открытая или лапароскопическая операция >45 мин', 5: 'Плановое эндопротезирование сустава' }),
        one: checks('Факторы по 1 баллу', riskFields.one), two: checks('Факторы по 2 балла', riskFields.two),
        three: checks('Факторы по 3 балла', riskFields.three), five: checks('Факторы по 5 баллов', riskFields.five), done
    };
    const pyl = [['liver', 'Цирроз печени', 2], ['cancer', 'Активное злокачественное заболевание или СПИД', 1], ['steroids', 'Системные стероиды', 1],
        ['pulpShock', 'Шок до операции: САД <100 и пульс >100', 1], ['admissionDelay', 'От перфорации до госпитализации прошло >24 ч', 1]];
    const boey = [['illness', 'Тяжёлое сопутствующее заболевание', 1], ['boeyShock', 'Предоперационный шок: САД <100', 1],
        ['operationDelay', 'От перфорации до операции прошло >24 ч', 1]];
    const rcri = [['procedure', 'Операция высокого риска: внутрибрюшная, внутригрудная или сосудистая выше паховой связки'],
        ['ischemic', 'Ишемическая болезнь сердца'], ['heartFailure', 'Сердечная недостаточность'], ['stroke', 'Инсульт или ТИА'], ['insulin', 'Лечение инсулином']];
    const ripasa = [['pain', 'Боль в правой подвздошной области', 0.5], ['migration', 'Миграция боли в правую подвздошную область', 0.5],
        ['nausea', 'Тошнота и рвота', 1], ['anorexia', 'Анорексия', 1], ['tenderness', 'Болезненность в правой подвздошной области', 1],
        ['guarding', 'Мышечная защита в правой подвздошной области', 2], ['rebound', 'Симптом Щёткина–Блюмберга', 1],
        ['rovsing', 'Симптом Ровзинга', 2], ['urine', 'Отрицательный анализ мочи', 1]];
    const adultZones = [ ['head', 'Голова и шея', 9], ['rightArm', 'Правая рука', 9], ['leftArm', 'Левая рука', 9], ['front', 'Передняя поверхность туловища', 18],
        ['back', 'Задняя поверхность туловища', 18], ['rightLeg', 'Правая нога', 18], ['leftLeg', 'Левая нога', 18], ['perineum', 'Промежность', 1] ];
    const lundZones = [ ['head', 'Голова'], ['neck', 'Шея', 2], ['front', 'Передняя поверхность туловища', 13], ['back', 'Спина', 13], ['buttocks', 'Обе ягодицы', 5],
        ['rightUpperArm', 'Правое плечо', 4], ['leftUpperArm', 'Левое плечо', 4], ['rightForearm', 'Правое предплечье', 3], ['leftForearm', 'Левое предплечье', 3],
        ['rightHand', 'Правая кисть', 2.5], ['leftHand', 'Левая кисть', 2.5], ['rightThigh', 'Правое бедро'], ['leftThigh', 'Левое бедро'],
        ['rightShin', 'Правая голень'], ['leftShin', 'Левая голень'], ['rightFoot', 'Правая стопа', 3.5], ['leftFoot', 'Левая стопа', 3.5], ['perineum', 'Промежность', 1] ];
    const clavien = { I: 'Отклонение от обычного течения без специального лечения или вмешательства',
        II: 'Требуется лекарственное лечение сверх допустимого для I, переливание крови или полное парентеральное питание',
        IIIa: 'Хирургическое, эндоскопическое или лучевое вмешательство без общей анестезии',
        IIIb: 'Вмешательство под общей анестезией', IVa: 'Опасное для жизни осложнение в ОРИТ с недостаточностью одного органа',
        IVb: 'Опасное для жизни осложнение в ОРИТ с полиорганной недостаточностью', V: 'Смерть пациента' };

    function tokyoCard(cholangitis) {
        const moderate = cholangitis ? { count: lab.whiteCells, heat: lab.temperature, age,
            bilirubin: number('Общий билирубин, мкмоль/л', 0, 1500), albumin: number('Альбумин, г/л', 0, 90), albuminLower: number('Нижняя граница нормы альбумина, г/л', 1, 90) }
            : { count: lab.whiteCells, mass: choice('Пальпируемое болезненное образование в правом подреберье'), hours: number('Длительность симптомов, ч', 0, 2000),
                localSevere: choice('Выраженные местные изменения: гангрена, эмфизематозное воспаление, абсцесс или желчный перитонит') };
        // Use the canonical lab field name for BARS imports.
        const { count, ...rest } = moderate;
        const fields = { a: choice(cholangitis ? 'A · системное воспаление: лихорадка/озноб или лабораторные признаки' : 'A · местные признаки: симптом Мёрфи либо боль, болезненность или образование справа под рёбрами'),
            b: choice(cholangitis ? 'B · холестаз: желтуха или характерные изменения печёночных проб' : 'B · системное воспаление: лихорадка, повышение СРБ или лейкоцитов'),
            c: choice(cholangitis ? 'C · визуализация: расширение протоков или выявленная причина обструкции' : 'C · характерные признаки при визуализации'),
            organ: checks('Органная дисфункция — степень III (TG18)', organ), whiteCells: count, ...rest,
            organChecked: choice('Проверены критерии органной дисфункции', { yes: 'Да' }) };
        if (cholangitis) { fields.temperature = fields.heat; delete fields.heat; }
        return { name: cholangitis ? 'Острый холангит — TG18' : 'Острый холецистит — TG18', group, method: 'Tokyo Guidelines 2018', source: tokyo,
            guide: [cholangitis ? 'Подозрение: A + (B или C). Определённый диагноз по критериям: A + B + C. A включает температуру >38 °C или озноб, лейкоциты <4 или >10 × 10⁹/л либо СРБ ≥10 мг/л. B включает билирубин ≥34,2 мкмоль/л либо ЩФ, ГГТ, АСТ или АЛТ выше 1,5 верхней границы нормы.'
                : 'Подозрение: местный признак A и системный признак B. Для определённого диагноза по TG18 дополнительно нужен характерный результат визуализации C.',
                `Степень III определяется при наличии органной дисфункции. Степень II требует ${cholangitis ? 'двух' : 'хотя бы одного'} критерия из группы тяжести. ${cholangitis ? 'Пороги: лейкоциты >12 или <4 × 10⁹/л, температура ≥39 °C, возраст ≥75, билирубин ≥85,5 мкмоль/л, альбумин ниже 70% нижней границы нормы.' : 'Пороги: лейкоциты >18 × 10⁹/л и симптомы >72 часов. Другие критерии указаны в форме.'}`], fields,
            calculate(v) {
                if (!has(v, ['a', 'b', 'c'])) return incomplete('a', 'b', 'c');
                const suspected = positive(v.a) && (positive(v.b) || cholangitis && positive(v.c));
                const definite = suspected && positive(v.b) && positive(v.c);
                const diagnostic = definite ? 'выполнены критерии определённого диагноза' : suspected ? 'выполнены критерии подозрения' : 'диагностические критерии не выполнены';
                if (!suspected) return note(`TG18: ${diagnostic}.`);
                if (v.organ?.length) return note(`TG18: ${diagnostic}. Степень III.`, selected(v.organ, organ).join(', '));
                const keys = cholangitis ? ['whiteCells', 'temperature', 'age', 'bilirubin', 'albumin', 'albuminLower'] : ['whiteCells', 'mass', 'hours', 'localSevere'];
                if (!has(v, [...keys, 'organChecked'])) return { ...note(`TG18: ${diagnostic}.`), missing: [...keys, 'organChecked'] };
                const moderate = cholangitis ? +(v.whiteCells > 12 || v.whiteCells < 4) + +(v.temperature >= 39) + +(v.age >= 75) + +(v.bilirubin >= 85.5) + +(v.albumin < 0.7 * v.albuminLower) >= 2
                    : v.whiteCells > 18 || positive(v.mass) || v.hours > 72 || positive(v.localSevere);
                return note(`TG18: ${diagnostic}. Степень ${moderate ? 'II' : 'I'}.`);
            }
        };
    }

    return {
        aas: {
            name: 'Аппендицит — AAS', group, method: 'Adult Appendicitis Score · оригинальная шкала',
            source: source('Sammalkorpi и соавт. · таблица 2', 'https://doi.org/10.1186/1471-230X-14-114'),
            guide: ['Баллы определяются по боли, болезненности, мышечной защите, лейкоцитам, нейтрофилам и СРБ. Порог СРБ зависит от длительности симптомов, а баллы за болезненность — от пола и возраста.', '0–10 — низкая вероятность, 11–15 — промежуточная, ≥16 — высокая.'],
            related: [{ id: 'appendicitis', label: 'Альварадо / AIR' }, { id: 'ripasa', label: 'RIPASA' }],
            fields: { age, sex: choice('Пол', { male: 'Мужской', female: 'Женский' }), pain: choice('Боль в правой подвздошной области'), migration: choice('Миграция боли вправо'),
                tenderness: choice('Болезненность в правой подвздошной области'), guarding: choice('Мышечная защита', { 0: 'Нет', 2: 'Слабая', 4: 'Умеренная или выраженная' }),
                whiteCells: lab.whiteCells, neutrophils: number('Нейтрофилы, %', 0, 100), crp: lab.crp, hours: number('Длительность симптомов, ч', 0, 2000) },
            calculate(v, fields) {
                const keys = Object.keys(fields);
                if (!has(v, keys)) return incomplete(...keys);
                const crp = v.hours < 24 ? (v.crp >= 83 ? 1 : v.crp >= 25 ? 5 : v.crp >= 11 ? 3 : v.crp >= 4 ? 2 : 0) : (v.crp >= 152 ? 1 : v.crp >= 12 ? 2 : 0);
                return score('AAS', 23, [['Боль', positive(v.pain) ? 2 : 0], ['Миграция', positive(v.migration) ? 2 : 0],
                    ['Болезненность', positive(v.tenderness) ? (v.sex === 'female' && v.age < 50 ? 1 : 3) : 0], ['Мышечная защита', +v.guarding],
                    ['Лейкоциты', v.whiteCells >= 14 ? 3 : v.whiteCells >= 10.9 ? 2 : +(v.whiteCells >= 7.2)],
                    ['Нейтрофилы', v.neutrophils >= 83 ? 4 : v.neutrophils >= 75 ? 3 : v.neutrophils >= 62 ? 2 : 0], ['СРБ', crp]],
                    total => total <= 10 ? 'низкая вероятность' : total <= 15 ? 'промежуточная вероятность' : 'высокая вероятность');
            }
        },
        ripasa: {
            name: 'Аппендицит — RIPASA', group, method: 'RIPASA · приложение Г2 российских КР',
            source: source('КР Минздрава РФ · острый аппендицит у взрослых', 'https://base.garant.ru/408167669/'),
            guide: ['Суммируются демографические данные, жалобы, признаки осмотра, лейкоцитоз и отрицательный анализ мочи. Версия из российских КР содержит 14 параметров с максимумом 15 баллов.'],
            related: [{ id: 'appendicitis', label: 'Альварадо / AIR' }, { id: 'aas', label: 'AAS' }],
            fields: { age, sex: choice('Пол', { male: 'Мужской', female: 'Женский' }), hours: number('Длительность симптомов, ч', 0, 2000),
                whiteCells: lab.whiteCells, temperature: lab.temperature, ...conditions(ripasa) },
            calculate(v, fields) {
                const required = Object.keys(fields);
                if (!has(v, required)) return incomplete(...required);
                return score('RIPASA', 15, [['Возраст', v.age < 40 ? 1 : 0.5], ['Пол', v.sex === 'male' ? 1 : 0.5], ['Длительность', v.hours < 48 ? 1 : 0.5],
                    ['Температура >37', +(v.temperature > 37)], ['Лейкоциты >10', +(v.whiteCells > 10)], ...ripasa.map(([key, label, value]) => [label, positive(v[key]) ? value : 0])],
                    total => total < 5 ? 'крайне низкая вероятность' : total < 7.5 ? 'низкая вероятность' : total < 12 ? 'средняя вероятность' : 'высокая вероятность');
            }
        },
        cholecystitis: tokyoCard(false),
        cholangitis: tokyoCard(true),
        bisap: {
            name: 'Острый панкреатит — BISAP', group, method: 'Ранний прогноз в первые 24 ч', source: source('Wu и соавт. · BISAP', 'https://pubmed.ncbi.nlm.nih.gov/18519429/'),
            additionalSource: source('IMPACT · критерии SIRS в BISAP', 'https://impact.chp.gov.hk/calculator_8_1.php'),
            guide: ['По 1 баллу за возраст >60 лет, азот мочевины >25 мг/дл (мочевина около 8,93 ммоль/л), нарушение сознания, SIRS и плевральный выпот. Введите данные первых 24 часов госпитализации.',
                'Отметьте выполненные критерии SIRS. Два или больше дают один балл BISAP. Если отмечено меньше двух, подтвердите, что проверили все четыре.'],
            related: [{ id: 'atlanta', label: 'Классификация Atlanta' }],
            fields: { age, urea: number('Мочевина крови, ммоль/л', 0.1, 150), mentalBISAP: choice('Нарушение сознания (ШКГ <15)'),
                effusion: choice('Плевральный выпот'), sirs: checks('Критерии SIRS', sirsCriteria),
                sirsReviewed: choice('Проверены все 4 критерия SIRS', { yes: 'Да' }) },
            calculate(v) {
                const marked = new Set(v.sirs || []);
                const count = Object.keys(sirsCriteria).filter(key => marked.has(key)).length;
                const sirs = count >= 2;
                const reviewed = positive(v.sirsReviewed);
                const summary = `SIRS: отмечено ${count}/4. ${sirs ? 'Критерии выполнены.' : reviewed ? 'Критерии не выполнены.' : 'Для оценки проверьте оставшиеся критерии.'}`;
                const missing = ['age', 'urea', 'mentalBISAP', 'effusion'].filter(key => !has(v, [key]));
                if (!sirs && !reviewed) missing.push('sirsReviewed');
                if (missing.length) return { ...incomplete(...missing), reason: summary };
                const result = score('BISAP', 5, [['Возраст', +(v.age > 60)], ['Мочевина', +(v.urea * 2.8 > 25)],
                    ['Сознание', +positive(v.mentalBISAP)], ['SIRS', +sirs], ['Выпот', +positive(v.effusion)]]);
                return { ...result, reason: [summary, result.reason].filter(Boolean).join(' ') };
            }
        },
        atlanta: {
            name: 'Острый панкреатит — Atlanta', group, method: 'Пересмотренная классификация Atlanta · 2012',
            source: source('Международный консенсус · Atlanta', 'https://gut.bmj.com/content/62/1/102'),
            related: [{ id: 'marshall', label: 'Оценить органную недостаточность по Marshall' }, { id: 'bisap', label: 'BISAP' }],
            guide: ['Лёгкая форма — органной недостаточности и осложнений нет. Среднетяжёлая — транзиторная органная недостаточность или местные/системные осложнения. При органной недостаточности дольше 48 часов форма тяжёлая.', 'Органная недостаточность соответствует ≥2 баллам по одной из систем модифицированной шкалы Marshall.'],
            fields: { failure: choice('Органная недостаточность', { none: 'Нет', transient: 'Разрешилась в пределах 48 часов', ongoing: 'Сохраняется, прошло не более 48 часов', persistent: 'Сохраняется более 48 часов' }), complications: choice('Местные или системные осложнения') },
            calculate(v) {
                if (!v.failure) return incomplete('failure');
                if (v.failure === 'ongoing') {
                    const diaryText = 'Atlanta: предварительная оценка. Органная недостаточность сохраняется, с её начала прошло не более 48 часов. Окончательная степень тяжести уточняется в динамике.';
                    return { message: diaryText, diaryText };
                }
                if (v.failure === 'persistent') return note('Atlanta: тяжёлая форма.', 'Органная недостаточность сохраняется более 48 часов.');
                if (v.failure === 'transient') return note('Atlanta: среднетяжёлая форма.', 'Транзиторная органная недостаточность.');
                if (!v.complications) return incomplete('complications');
                return note(`Atlanta: ${positive(v.complications) ? 'среднетяжёлая' : 'лёгкая'} форма.`);
            }
        },
        marshall: {
            name: 'Панкреатит — модифицированная шкала Marshall', group, method: 'Модифицированная шкала Marshall · органная недостаточность',
            source: source('Пересмотренная Atlanta · таблица 1', 'https://gut.bmj.com/content/62/1/102'),
            guide: ['Три системы оцениваются отдельно по 0–4 балла. Органная недостаточность соответствует ≥2 баллам хотя бы по одной системе. Оцените длительность в карточке Atlanta. При исходной почечной недостаточности оценивают острое ухудшение относительно исходной функции.'],
            related: [{ id: 'pf', label: 'Рассчитать PaO₂/FiO₂' }, { id: 'atlanta', label: 'Перейти к Atlanta' }],
            fields: { pfRatio: number('PaO₂/FiO₂, мм рт. ст.', 1, 1000), creatinine, circulatory: choice('Сердечно-сосудистая функция', {
                0: 'САД ≥90 мм рт. ст.', 1: 'САД <90, отвечает на инфузию', 2: 'САД <90, не отвечает на инфузию',
                3: 'САД <90 и pH <7,3', 4: 'САД <90 и pH <7,2' }) },
            calculate(v, fields) {
                const required = Object.keys(fields);
                if (!has(v, required)) return incomplete(...required);
                const breathing = v.pfRatio > 400 ? 0 : v.pfRatio > 300 ? 1 : v.pfRatio > 200 ? 2 : v.pfRatio > 100 ? 3 : 4;
                const renal = v.creatinine < 134 ? 0 : v.creatinine < 170 ? 1 : v.creatinine < 311 ? 2 : v.creatinine <= 439 ? 3 : 4;
                const failed = Math.max(breathing, renal, +v.circulatory) >= 2;
                return note(`Marshall: дыхание ${breathing}, почки ${renal}, кровообращение ${v.circulatory}. ${failed ? 'Критерий органной недостаточности выполнен.' : 'Критерий органной недостаточности не выполнен.'}`);
            }
        },
        caprini: {
            name: 'Каприни — риск ВТЭО', group, method: 'Caprini RAM · таблица ACCP 2012',
            source: source('ACCP · таблица 7 и рекомендации для общей хирургии', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC3278061/'),
            guide: ['Баллы за возраст, ИМТ и вид операции прибавляются к отмеченным факторам весом 1, 2, 3 или 5 баллов. Категории для общей абдоминальной и тазовой хирургии: 0 — очень низкий, 1–2 — низкий, 3–4 — умеренный, от 5 — высокий риск.'],
            fields: capriniFields,
            calculate(v) {
                if (!has(v, ['age', 'bmi', 'surgery', 'done'])) return incomplete('age', 'bmi', 'surgery', 'done');
                const factors = [['Возраст', v.age >= 75 ? 3 : v.age >= 61 ? 2 : +(v.age >= 41)], ['ИМТ >25', +(v.bmi > 25)], ['Операция', +v.surgery]];
                for (const [key, weight] of [['one', 1], ['two', 2], ['three', 3], ['five', 5]]) {
                    factors.push(...selected(v[key], riskFields[key]).map(label => [label, weight]));
                }
                const total = factors.reduce((sum, [, value]) => sum + value, 0);
                return note(`Каприни: ${total} баллов. ${total === 0 ? 'Очень низкий' : total <= 2 ? 'Низкий' : total <= 4 ? 'Умеренный' : 'Высокий'} риск ВТЭО.`,
                    factors.filter(([, value]) => value).map(([label, value]) => `${label} +${value}`).join(', '));
            }
        },
        clavien: {
            name: 'Послеоперационные осложнения — Clavien–Dindo', group, method: 'Классификация Clavien–Dindo',
            source: source('ESAIC · классификация и суффикс d', 'https://esaic.org/wp-content/uploads/2023/12/encore-appendix-10-clavien-dindo-classification-v1-0-21dec20.pdf'),
            guide: ['Выберите наиболее тяжёлое последствие отмеченного осложнения. К I относят лечение допустимыми симптоматическими средствами, физиотерапию и раскрытие раны у постели пациента. Суффикс d указывает, что осложнение сохраняется при выписке.'],
            fields: { complication: choice('Тяжесть осложнения', clavien), discharge: { ...choice('Осложнение сохраняется при выписке'), show: v => v.complication && v.complication !== 'V' } },
            calculate(v) {
                if (!v.complication || v.complication !== 'V' && !v.discharge) return incomplete('complication', ...(v.complication && v.complication !== 'V' ? ['discharge'] : []));
                return note(`Clavien–Dindo: ${v.complication}${v.complication !== 'V' && positive(v.discharge) ? 'd' : ''}.`, clavien[v.complication]);
            }
        },
        hinchey: {
            name: 'Дивертикулит — модифицированная Hinchey', group, method: 'Модифицированная классификация Kaiser',
            source: source('WSES · классификации острого дивертикулита', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7206757/'),
            guide: ['Стадия от 0 до IV определяется по распространённости воспаления, абсцесса и перитонита. Используйте данные КТ и, для характеристики распространённого перитонита, данные операции.'],
            fields: { stage: choice('Наиболее распространённое изменение', { 0: 'Клинически лёгкий дивертикулит', Ia: 'Ограниченное параколическое воспаление', Ib: 'Параколический или мезоколический абсцесс',
                II: 'Тазовый, отдалённый внутрибрюшной или забрюшинный абсцесс', III: 'Разлитой гнойный перитонит', IV: 'Каловый перитонит' }) },
            calculate(v, fields) { return has(v, ['stage']) ? note(`Модифицированная Hinchey: ${v.stage}.`, fields.stage.options[v.stage]) : incomplete('stage'); }
        },
        perforated: {
            name: 'Перфоративная язва — Boey / PULP', group, method: 'Предоперационные шкалы риска', source: perforation,
            additionalSource: source('Таблица критериев Boey и PULP', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4341864/'),
            additionalSources: [source('ASA · определения классов и примеры', 'https://mss.apps.dental.upenn.edu/medical-history/asa-classification/')],
            guide: ['Boey суммирует три фактора по 1 баллу. В PULP дополнительно учитываются возраст, сопутствующие заболевания, стероиды, креатинин и класс ASA.',
                'Выберите класс ASA I–V. Окончательный класс определяет анестезиолог. Буква E (Emergency / экстренное вмешательство) обозначает срочность, а баллы PULP начисляются по номеру класса.',
                'Определения шока и интервал от перфорации различаются. Для Boey указывают время до операции, для PULP — до госпитализации.'],
            related: [{ id: 'blatchford', label: 'Кровотечение из верхних отделов ЖКТ — Glasgow–Blatchford' }],
            fields: { ...conditions(boey), age, ...conditions(pyl), creatinine, asa: { ...choice('Физический статус ASA', asaOptions), radio: true } },
            calculate(v) {
                const boeyKeys = boey.map(([key]) => key);
                const pulpKeys = ['age', 'creatinine', 'asa', ...pyl.map(([key]) => key)];
                const results = [];
                if (has(v, boeyKeys)) results.push(score('Boey', 3, boey.map(([key, label]) => [label, +positive(v[key])])));
                if (has(v, pulpKeys) && Object.hasOwn(asaClasses, v.asa)) {
                    const { grade, points } = asaClasses[v.asa];
                    results.push(score('PULP', 18, [['Возраст >65', v.age > 65 ? 3 : 0],
                        ...pyl.map(([key, label, value]) => [label, positive(v[key]) ? value : 0]),
                        ['Креатинин', v.creatinine > 130 ? 2 : 0], [`ASA ${grade}`, points]], total => total > 6 ? 'высокий риск' : '0–6 баллов'));
                }
                return { ...note(results.map(x => x.text).join(' '), results.map(x => x.reason).filter(Boolean).join(' · ')), missing: [...boeyKeys, ...pulpKeys] };
            }
        },
        rcri: {
            name: 'Некардиальная операция — RCRI', group, method: 'Revised Cardiac Risk Index · AHA/ACC 2024',
            source: source('AHA/ACC · периоперационная оценка', 'https://doi.org/10.1161/CIR.0000000000001285'),
            guide: ['Шесть факторов по 1 баллу. Учитываются тип операции, сердечные и цереброваскулярные заболевания, инсулинотерапия и предоперационный креатинин.'],
            fields: { ...conditions(rcri), creatinine },
            calculate(v, fields) {
                const keys = Object.keys(fields);
                if (!has(v, keys)) return incomplete(...keys);
                return score('RCRI', 6, [...rcri.map(([id, label]) => [label, +positive(v[id])]), ['Креатинин ≥2 мг/дл', +(v.creatinine >= 176.8)]]);
            }
        },
        burnArea: {
            name: 'Площадь ожога у взрослого — правило девяток', group, method: 'Правило девяток · доля поверхности тела', source: burns,
            guide: ['Для каждой поражённой зоны введите процент самой зоны, например 50 для половины ноги. Вклад зоны равен её доле от всей поверхности тела, умноженной на введённый процент. Поверхностную эритему не включают в площадь для расчёта инфузии.'],
            related: [{ id: 'burns', label: 'Расчёт инфузии при ожоговом шоке' }, { id: 'lundBrowder', label: 'Диаграмма Лунда–Браудера' }],
            fields: { ...Object.fromEntries(adultZones.map(([key, label, weight]) => [key, number(`${label} · ${weight}% ПТ, охват зоны %`, 0, 100)])), done },
            calculate(v) {
                if (!v.done) return incomplete('done');
                const area = adultZones.reduce((sum, [key, , weight]) => sum + weight * (v[key] || 0) / 100, 0);
                return { ...note(`Площадь ожога по правилу девяток: ${Number(area.toFixed(2))}% поверхности тела.`), transfer: { area: Number(area.toFixed(2)) } };
            }
        },
        lundBrowder: {
            name: 'Площадь ожога у детей — Лунд–Браудер', group, pediatric: true, method: 'Возрастная диаграмма Лунда–Браудера',
            source: source('SCCM · диаграмма Лунда–Браудера', 'https://sccm.org/SCCM/media/SCCM/PDFs/FCCS7-Basic-Trauma-and-Burn-Support.pdf#page=26'),
            additionalSource: burns,
            guide: ['Возраст меняет долю головы, бёдер и голеней. Используются колонки 0, 1, 5, 10 и 15 лет для соответствующих возрастных групп. Укажите процент всей зоны с обеих сторон тела, например 50 для всей передней поверхности одной голени. Подтвердите, что все поражённые зоны учтены.'],
            fields: { age: number('Полных лет на момент травмы', 0, 17, 1),
                ...Object.fromEntries(lundZones.map(([key, label]) => [key, number(`${label} · охват зоны, %`, 0, 100)])), done },
            calculate(v) {
                if (!has(v, ['age', 'done'])) return incomplete('age', 'done');
                const band = v.age >= 15 ? 4 : v.age >= 10 ? 3 : v.age >= 5 ? 2 : v.age >= 1 ? 1 : 0;
                const [head, thigh, shin] = [[19, 5.5, 5], [17, 6.5, 5], [13, 8, 5.5], [11, 8.5, 6], [9, 9, 6.5]][band];
                const ageZones = { head, rightThigh: thigh, leftThigh: thigh, rightShin: shin, leftShin: shin };
                const area = lundZones.reduce((sum, [key, , weight]) => sum + (weight ?? ageZones[key]) * (v[key] || 0) / 100, 0);
                return note(`Лунд–Браудер: ${Number(area.toFixed(2))}% поверхности тела.`, `Возрастная колонка ${[0, 1, 5, 10, 15][band]} лет.`);
            }
        }
    };
});
