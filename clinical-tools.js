(function (scope) {
    'use strict';

    const yesNo = { yes: 'Да', no: 'Нет' };
    const leg = { right: 'Правая нога', left: 'Левая нога' };
    const limb = { ...leg, rightArm: 'Правая рука', leftArm: 'Левая рука' };
    const side = { right: 'Справа', left: 'Слева' };
    const choice = (label, options = yesNo) => ({ label, options });
    const number = (label, min, max, step = 'any') => ({ label, min, max, step });
    const note = (text, reason = '') => ({ text, reason });
    const positive = value => value === 'yes';
    const incomplete = (...keys) => ({ missing: keys });
    const has = (values, keys) => keys.every(key => values[key] != null && values[key] !== '');

    const ceapSigns = [
        ['c1', 'C1', 'Телеангиэктазии или ретикулярные вены'],
        ['c2', 'C2', 'Варикозные вены'],
        ['c3', 'C3', 'Венозный отёк'],
        ['c4a', 'C4a', 'Венозная пигментация или экзема'],
        ['c4b', 'C4b', 'Липодерматосклероз или белая атрофия'],
        ['c4c', 'C4c', 'Венозная корона стопы'],
        ['c5', 'C5', 'Зажившая венозная язва'],
        ['c6', 'C6', 'Активная венозная язва']
    ];
    const zones = {
        M1: 'M1 · Подмечевидная', M2: 'M2 · Эпигастральная', M3: 'M3 · Пупочная',
        M4: 'M4 · Подпупочная', M5: 'M5 · Надлобковая', L1: 'L1 · Подрёберная',
        L2: 'L2 · Боковая', L3: 'L3 · Подвздошная', L4: 'L4 · Поясничная'
    };
    const defect = number('Размер грыжевых ворот, см', 0.1, 100);
    const source = (label, url) => ({ label, url });
    const alat = source('КР Минздрава РФ · 2025', 'https://cr.minzdrav.gov.ru/preview-cr/1006_1');
    const hemorrhoids = source('КР Минздрава РФ · 2024', 'https://base.garant.ru/410464128/');
    const pressure = number('Систолическое АД, мм рт. ст.', 1, 350);
    // SVS stage matrix. Each row is W, then a group for each I, then fI within the group.
    const wifiStages = [
        ['1123', '1234', '2234', '2334'],
        ['1123', '1234', '2344', '3344'],
        ['2234', '3344', '3444', '4444'],
        ['3344', '4444', '4444', '4444']
    ];
    function score(name, maximum, points, category) {
        const total = points.reduce((sum, [, value]) => sum + value, 0);
        return note(`${name}: ${total}/${maximum}${category ? `, ${category(total)}` : ''}.`,
            points.filter(([, value]) => value).map(([label, value]) => `${label} +${value}`).join(', '));
    }
    const tools = {
        chronic: {
            name: 'Хроническая артериальная ишемия', method: 'Стадия по Фонтейну',
            source: source('КР Минздрава РФ · 2025, таблица 4', 'https://www.consultant.ru/document/cons_doc_LAW_517179/6470344f80ff79223dd349490c25c2a8703a6265/'),
            guide: ['I — без симптомов ишемии. IIa — хромота при дистанции безболевой ходьбы от 200 м, IIb — менее 200 м. III — ишемическая боль в покое. IV — ишемические трофические нарушения, язва или гангрена.',
                'Стадию определяют для каждой ноги отдельно. При сахарном диабете карточка подскажет, как оценить угрозу конечности.'],
            fields: {
                side: choice('Конечность', leg), diabetes: choice('Сахарный диабет'),
                tissue: choice('Ишемические трофические нарушения, язва или гангрена'),
                rest: choice('Ишемическая боль в покое'), claudication: choice('Перемежающаяся хромота'),
                distance: { ...number('Дистанция безболевой ходьбы, м', 1, 20000), show: v => positive(v.claudication) }
            },
            calculate(v) {
                const result = (stage, reason) => note(`${leg[v.side]}. Хроническая ишемия, стадия ${stage} по Фонтейну.`, reason);
                if (!v.diabetes) return incomplete('diabetes');
                if (positive(v.diabetes)) return {
                    message: 'При сахарном диабете и подозрении на угрожающую ишемию оцените рану, кровоснабжение и инфекцию стопы по WIfI.',
                    nextTool: { id: 'wifi', label: 'Перейти к WIfI' }
                };
                if (!v.side || !v.tissue) return incomplete('side', 'tissue');
                if (positive(v.tissue)) return result('IV', 'Ишемические трофические нарушения, язва или гангрена');
                if (!v.rest) return incomplete('rest');
                if (positive(v.rest)) return result('III', 'Ишемическая боль в покое');
                if (!v.claudication) return incomplete('claudication');
                if (!positive(v.claudication)) return result('I', 'Хромота, боль в покое и ишемический дефект тканей отсутствуют');
                if (v.distance == null) return incomplete('distance');
                return result(v.distance < 200 ? 'IIb' : 'IIa', `Дистанция безболевой ходьбы ${v.distance} м`);
            }
        },
        wifi: {
            name: 'Угроза потери конечности (WIfI)', method: 'Классификация SVS WIfI',
            source: source('SVS · таблица клинических стадий WIfI', 'https://eguideline.guidelinecentral.com/i/1309717-chronic-limb-threatening-ischemia/7'),
            additionalSource: source('Global Vascular Guidelines · таблицы 3.2–3.5', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC8369495/'),
            guide: ['При подозрении на хроническую ишемию, угрожающую конечности, для каждой ноги оценивают рану (W), ишемию (I) и инфекцию стопы (fI). Стадию 1–4 определяет сочетание степеней по таблице SVS.',
                'Стадия 4 означает высокий риск большой ампутации. Возможность сохранить функциональную стопу ещё оценивают, даже при сочетании W3 I3 fI3. Стадия 5 означает, что клиническая команда признала функциональное сохранение стопы невозможным.',
                'Для такого заключения оценивают жизнеспособность тканей, распространённость некроза и инфекции, сохранность опорных структур и возможность восстановить кровоток и закрыть дефект. Пример — разрушение пяточной кости и мягких тканей пятки, при котором восстановить опорную поверхность невозможно. Калькулятор WIfI выводит стадии 1–4 по таблице. Стадию 5 определяют клинически.',
                'Для ишемии введите систолическое давление на пальце. Если корректное измерение недоступно, используйте TcPO₂. Пороги I0–I3, мм рт. ст. — ≥60, 40–<60, 30–<40 и <30 соответственно.',
                'Для местной инфекции нужны минимум два признака: отёк или уплотнение, покраснение, боль, локальное тепло, гнойное отделяемое. При fI1 поражены кожа и подкожная клетчатка, а покраснение, если оно есть, распространяется более чем на 0,5 и не более чем на 2 см от раны. Покраснение >2 см или инфекция глубоких тканей без системных признаков соответствует fI2.',
                'Для fI3 инфекция сопровождается минимум двумя критериями SIRS. Учитываются температура >38 или <36 °C, пульс >90/мин, ЧДД >20/мин или PaCO₂ <32 мм рт. ст., лейкоциты >12 или <4 × 10⁹/л либо ≥10% незрелых форм.'],
            fields: {
                side: choice('Конечность', leg),
                wound: choice('Рана и гангрена (W)', {
                    0: 'W0 — язвы и гангрены нет',
                    1: 'W1 — небольшая поверхностная язва без гангрены. Обнажение кости возможно только на уровне дистальной фаланги',
                    2: 'W2 — глубокая язва с обнажением кости, сустава или сухожилия, поверхностная язва пятки без поражения пяточной кости либо гангрена пальцев',
                    3: 'W3 — обширная глубокая язва переднего или среднего отдела стопы, глубокая язва пятки либо обширная гангрена'
                }),
                perfusionMethod: choice('Метод оценки кровоснабжения', { toe: 'Систолическое давление на пальце', oxygen: 'Транскутанное напряжение кислорода (TcPO₂)' }),
                perfusion: number('Измеренное значение, мм рт. ст.', 0, 300),
                infection: choice('Инфекция стопы (fI)', {
                    0: 'fI0 — признаков инфекции нет',
                    1: 'fI1 — локальная инфекция кожи и подкожной клетчатки',
                    2: 'fI2 — покраснение >2 см или инфекция глубоких тканей без системных признаков',
                    3: 'fI3 — инфекция с системной воспалительной реакцией (≥2 критериев SIRS)'
                })
            },
            calculate(v, fields) {
                const required = Object.keys(fields);
                if (!has(v, required)) return incomplete(...required);
                const ischemia = v.perfusion >= 60 ? 0 : v.perfusion >= 40 ? 1 : v.perfusion >= 30 ? 2 : 3;
                const stage = Number(wifiStages[v.wound][ischemia][v.infection]);
                const risk = ['', 'очень низкий', 'низкий', 'умеренный', 'высокий'][stage];
                return note(`${leg[v.side]}. WIfI: W${v.wound} I${ischemia} fI${v.infection}. Стадия ${stage}, ${risk} риск большой ампутации в течение года.`,
                    `${fields.perfusionMethod.options[v.perfusionMethod]} ${v.perfusion} мм рт. ст.`);
            }
        },
        acute: {
            name: 'Острая артериальная ишемия', method: 'Классификация Затевахина', source: alat,
            guide: ['Степень определяет самый тяжёлый из отмеченных признаков. 1 — боль, онемение или парестезии при сохранённых движениях. 2А — парез, 2Б — паралич, 2В — субфасциальный отёк. 3А — дистальная контрактура, 3Б — тотальная.'],
            fields: {
                side: choice('Конечность', limb),
                contracture: choice('Контрактура', { none: 'Нет', distal: 'Дистальная', total: 'Тотальная' }),
                edema: choice('Субфасциальный отёк'),
                movement: choice('Движения', { normal: 'Сохранены', paresis: 'Парез', paralysis: 'Паралич' }),
                symptoms: choice('Боль, онемение или парестезии')
            },
            calculate(v, fields) {
                const result = (grade, reason) => note(`${fields.side.options[v.side]}. Острая ишемия, степень ${grade} по Затевахину.`, reason);
                if (!has(v, ['side', 'contracture'])) return incomplete('side', 'contracture');
                if (v.contracture === 'total') return result('3Б', 'Тотальная контрактура');
                if (v.contracture === 'distal') return result('3А', 'Дистальная контрактура');
                if (!v.edema) return incomplete('edema');
                if (positive(v.edema)) return result('2В', 'Субфасциальный отёк');
                if (!v.movement) return incomplete('movement');
                if (v.movement === 'paralysis') return result('2Б', 'Паралич');
                if (v.movement === 'paresis') return result('2А', 'Парез');
                if (!v.symptoms) return incomplete('symptoms');
                if (positive(v.symptoms)) return result('1', 'Боль, онемение или парестезии');
                return { message: 'Отмеченные признаки не определяют степень по Затевахину.' };
            }
        },
        rutherford: {
            name: 'Острая ишемия нижней конечности (Rutherford)', method: 'Классификация Rutherford',
            source: source('ACC/AHA · 2024, рисунок 8', 'https://doi.org/10.1161/CIR.0000000000001251'),
            guide: ['Категория зависит от чувствительности, движений, артериального и венозного допплеровских сигналов. I — функции сохранены, оба сигнала определяются. При сохранённом венозном и отсутствующем артериальном сигнале IIa соответствует сохранённым движениям и чувствительности либо её снижению только в пальцах. IIb соответствует снижению чувствительности за пределами пальцев и мышечной слабости. III — полная потеря чувствительности и движений, оба сигнала отсутствуют.'],
            fields: {
                side: choice('Конечность', leg),
                sensation: choice('Потеря чувствительности', { none: 'Нет', toes: 'Только пальцы', extended: 'За пределами пальцев', complete: 'Полная' }),
                motor: choice('Движения', { normal: 'Сохранены', weak: 'Лёгкая или умеренная слабость', paralysis: 'Паралич' }),
                artery: choice('Артериальный допплеровский сигнал'), vein: choice('Венозный допплеровский сигнал')
            },
            calculate(v, fields) {
                const keys = Object.keys(fields);
                if (!has(v, keys)) return incomplete(...keys);
                const profiles = {
                    'none/normal/yes/yes': 'I', 'none/normal/no/yes': 'IIa', 'toes/normal/no/yes': 'IIa',
                    'extended/weak/no/yes': 'IIb', 'complete/paralysis/no/no': 'III'
                };
                const grade = profiles[[v.sensation, v.motor, v.artery, v.vein].join('/')];
                if (!grade) return { message: 'Сочетание признаков не соответствует одной категории в таблице. Проверьте неврологический осмотр и допплеровские сигналы.' };
                return note(`${leg[v.side]}. Острая ишемия, категория ${grade} по Rutherford.`,
                    `Чувствительность: ${fields.sensation.options[v.sensation]}. Движения: ${fields.motor.options[v.motor]}. Допплер: артериальный сигнал ${yesNo[v.artery].toLowerCase()}, венозный ${yesNo[v.vein].toLowerCase()}.`);
            }
        },
        ceap: {
            name: 'Хронические заболевания вен (CEAP)', method: 'Клинический класс CEAP 2020',
            source: source('CEAP 2020', 'https://pubmed.ncbi.nlm.nih.gov/32113854/'),
            guide: ['Для каждой ноги выбирается наивысший клинический класс. C0 — видимых и пальпируемых признаков нет, C1 — телеангиэктазии или ретикулярные вены, C2 — варикозные вены, C3 — венозный отёк, C4a–c — изменения кожи и подкожной клетчатки, C5 — зажившая венозная язва, C6 — активная язва.',
                'Индекс s обозначает симптомы венозного происхождения, a — их отсутствие, r — рецидив для C2 или C6.'],
            fields: {
                side: choice('Конечность', leg),
                signs: { label: 'Признаки венозного заболевания', checks: Object.fromEntries(ceapSigns.map(([key, , label]) => [key, label])) },
                examined: choice('Клинические признаки оценены', { yes: 'Да, осмотр завершён' }),
                recurrentVeins: { ...choice('Рецидив варикозных вен'), show: v => v.signs?.includes('c2') },
                recurrentUlcer: { ...choice('Рецидив активной язвы'), show: v => v.signs?.includes('c6') },
                symptomatic: choice('Симптомы венозного происхождения')
            },
            calculate(v) {
                if (!has(v, ['side', 'examined', 'symptomatic'])) return incomplete('side', 'examined', 'symptomatic');
                const active = ceapSigns.filter(([key]) => v.signs?.includes(key));
                if (active.some(([key]) => key === 'c6') && !v.recurrentUlcer) return incomplete('recurrentUlcer');
                if (active.at(-1)?.[0] === 'c2' && !v.recurrentVeins) return incomplete('recurrentVeins');
                const [key, code] = active.at(-1) || ['', 'C0'];
                const recurrence = key === 'c2' && positive(v.recurrentVeins) || key === 'c6' && positive(v.recurrentUlcer) ? 'r' : '';
                return note(`${leg[v.side]}. CEAP 2020, клинический класс ${code}${recurrence}${positive(v.symptomatic) ? 's' : 'a'}.`,
                    active.map(([, , label]) => label).join(', ') || 'Видимые и пальпируемые признаки отсутствуют');
            }
        },
        groin: {
            name: 'Паховая и бедренная грыжа', method: 'Классификация EHS для паховых и бедренных грыж',
            source: source('КР Минздрава РФ · 2024', 'https://base.garant.ru/410566348/'),
            guide: ['Код состоит из признака рецидива (P — первичная, R — рецидивная), типа дефекта (L — косая паховая, M — прямая паховая, F — бедренная) и размера ворот. 1 — менее 1,5 см, 2 — от 1,5 до 3 см включительно, 3 — более 3 см.'],
            fields: {
                side: choice('Сторона', side), recurrence: choice('Грыжа', { P: 'Первичная', R: 'Рецидивная' }),
                type: choice('Подтверждённый тип', { L: 'Косая паховая', M: 'Прямая паховая', F: 'Бедренная' }), width: defect
            },
            calculate(v, fields) {
                if (!has(v, Object.keys(fields))) return incomplete(...Object.keys(fields));
                const size = v.width < 1.5 ? 1 : v.width <= 3 ? 2 : 3;
                return note(`${fields.type.options[v.type]} грыжа ${side[v.side].toLowerCase()}, ${fields.recurrence.options[v.recurrence].toLowerCase()}. EHS ${v.recurrence}${v.type}${size}.`,
                    `Ширина грыжевых ворот ${v.width} см`);
            }
        },
        primary: {
            name: 'Пупочная и эпигастральная грыжа', method: 'EHS/AHS 2020',
            source: source('Рекомендации EHS/AHS · 2020', 'https://doi.org/10.1002/bjs.11489'),
            guide: ['Категория определяется по диаметру грыжевых ворот. Малая — до 1 см включительно, средняя — более 1 и до 4 см включительно, большая — более 4 см.'],
            fields: { type: choice('Локализация', { umbilical: 'Пупочная', epigastric: 'Эпигастральная' }), width: defect },
            calculate(v, fields) {
                if (!has(v, ['type', 'width'])) return incomplete('type', 'width');
                const size = v.width <= 1 ? 'малая' : v.width <= 4 ? 'средняя' : 'большая';
                return note(`${fields.type.options[v.type]} грыжа, ${size} по EHS/AHS.`, `Диаметр дефекта ${v.width} см`);
            }
        },
        incisional: {
            name: 'Послеоперационная вентральная грыжа', method: 'EHS 2009',
            source: source('Классификация EHS · 2009', 'https://pubmed.ncbi.nlm.nih.gov/19495920/'),
            guide: ['В код входят срединные зоны M1–M5 или боковые зоны L1–L4. Категорию определяет максимальная поперечная ширина дефекта. W1 — менее 4 см, W2 — от 4 до 10 см включительно, W3 — более 10 см. Рецидив после пластики указывается отдельно.'],
            fields: { zones: { label: 'Зоны дефекта', checks: zones }, width: defect, recurrence: choice('Рецидив после пластики') },
            calculate(v) {
                if (!v.zones?.length || !has(v, ['width', 'recurrence'])) return incomplete('zones', 'width', 'recurrence');
                const width = v.width < 4 ? 'W1' : v.width <= 10 ? 'W2' : 'W3';
                return note(`Послеоперационная вентральная грыжа. EHS ${v.zones.join(', ')} ${width}. Рецидив: ${positive(v.recurrence) ? 'да' : 'нет'}.`,
                    `Максимальная поперечная ширина дефекта ${v.width} см`);
            }
        },
        hemorrhoids: {
            name: 'Хронический внутренний геморрой', method: 'Стадия I–IV', source: hemorrhoids,
            guide: ['Стадия определяется по выпадению внутренних узлов и способу их вправления. I — выпадения нет, II — узлы вправляются сами, III — требуется ручное вправление, IV — выпавшие узлы не вправляются.'],
            fields: { prolapse: choice('Выпадение внутренних узлов', {
                I: 'Узлы не выпадают', II: 'Выпадают и вправляются самостоятельно',
                III: 'Для вправления требуется ручное пособие', IV: 'Постоянно выпавшие узлы не вправляются'
            }) },
            calculate(v, fields) {
                if (!v.prolapse) return incomplete('prolapse');
                return note(`Хронический внутренний геморрой, стадия ${v.prolapse}.`, fields.prolapse.options[v.prolapse]);
            }
        },
        thrombosis: {
            name: 'Острый тромбоз геморроидальных узлов', method: 'Степень I–III', source: hemorrhoids,
            guide: ['При подтверждённом тромбозе степень зависит от распространения воспаления. I — воспаления узлов нет, II — воспаление ограничено узлами, III — воспаление распространяется на окружающие ткани.'],
            fields: { inflammation: choice('Воспаление при подтверждённом тромбозе', {
                I: 'Воспаление узлов отсутствует', II: 'Воспаление ограничено узлами',
                III: 'Воспаление распространяется на окружающие ткани'
            }) },
            calculate(v, fields) {
                if (!v.inflammation) return incomplete('inflammation');
                return note(`Острый тромбоз геморроидальных узлов, степень ${v.inflammation}.`, fields.inflammation.options[v.inflammation]);
            }
        },
        pneumonia: {
            name: 'Внебольничная пневмония', method: 'CRB‑65 / CURB‑65',
            source: source('NICE NG250 · 2025', 'https://www.nice.org.uk/guidance/NG250/chapter/recommendations'),
            related: [{ id: 'psi', label: 'PSI / PORT' }, { id: 'smartCop', label: 'SMART‑COP' }, { id: 'severePneumonia', label: 'Критерии АТО/АОИБ' }],
            guide: ['CRB‑65 даёт по 1 баллу за острое нарушение сознания, ЧДД ≥30/мин, систолическое АД <90 или диастолическое АД ≤60 мм рт. ст. и возраст ≥65 лет. Низкое АД даёт максимум 1 балл.',
                'CURB‑65 добавляет 1 балл при мочевине крови >7 ммоль/л. Максимум — 4 балла для CRB‑65 и 5 для CURB‑65.'],
            fields: {
                age: number('Возраст, лет', 18, 130, 1), confusion: choice('Острое нарушение сознания'),
                respiratory: number('Частота дыхания, в минуту', 1, 120, 1), systolic: pressure,
                diastolic: number('Диастолическое АД, мм рт. ст.', 1, 250), urea: number('Мочевина крови, ммоль/л', 0.1, 150)
            },
            calculate(v) {
                const required = ['age', 'confusion', 'respiratory', 'systolic', 'diastolic'];
                if (!has(v, required)) return incomplete(...required);
                if (v.diastolic > v.systolic) return { message: 'Проверьте значения артериального давления.' };
                const flags = [
                    [positive(v.confusion), 'острое нарушение сознания'], [v.respiratory >= 30, 'ЧДД ≥30'],
                    [v.systolic < 90 || v.diastolic <= 60, 'низкое АД'], [v.age >= 65, 'возраст ≥65']
                ];
                const reasons = flags.filter(([matched]) => matched).map(([, label]) => label);
                const crb = reasons.length;
                if (v.urea == null) return note(`CRB‑65: ${crb}/4.`, [...reasons, 'Для CURB‑65 нужна мочевина'].join('. '));
                if (v.urea > 7) reasons.push('мочевина >7 ммоль/л');
                return note(`CRB‑65: ${crb}/4. CURB‑65: ${reasons.length}/5.`, reasons.join(', '));
            }
        },
        severePneumonia: {
            name: 'Пневмония — АТО/АОИБ (ATS/IDSA)', method: 'Критерии АТО/АОИБ для тяжёлой внебольничной пневмонии',
            source: source('ATS/IDSA · 2019, таблица 1', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6812437/'),
            additionalSource: source('КР Минздрава РФ · внебольничная пневмония у взрослых', 'https://cr.minzdrav.gov.ru/preview-cr/654_2'),
            related: [{ id: 'smartCop', label: 'SMART‑COP' }, { id: 'pneumonia', label: 'CRB‑65 / CURB‑65' }],
            guide: ['Критерии тяжёлой пневмонии выполнены при наличии хотя бы 1 большого или 3 малых критериев. Большие критерии — дыхательная недостаточность с инвазивной ИВЛ и септический шок с вазопрессорами. Числовые критерии определяются по заполненным показателям. Если критерий уже отмечен вручную, он учитывается один раз.'],
            fields: {
                major: { label: 'Большие критерии', checks: {
                    ventilation: 'Дыхательная недостаточность с инвазивной ИВЛ', shock: 'Септический шок с вазопрессорами'
                } },
                minor: { label: 'Малые критерии', checks: {
                    respiratory: 'ЧДД ≥30/мин', oxygen: 'PaO₂/FiO₂ ≤250', infiltrates: 'Мультилобарная инфильтрация',
                    confusion: 'Нарушение сознания или дезориентация', urea: 'Азот мочевины ≥20 мг/дл',
                    leukopenia: 'Лейкоциты <4 × 10⁹/л вследствие инфекции', platelets: 'Тромбоциты <100 × 10⁹/л',
                    cold: 'Температура тела <36 °C', pressure: 'Гипотензия, требующая интенсивной инфузии'
                } },
                respiratory: number('ЧДД, в минуту', 1, 120, 1), temperature: number('Температура, °C', 25, 45),
                pao2: number('PaO₂, мм рт. ст.', 1, 800), fio2: number('FiO₂, %', 21, 100),
                urea: number('Мочевина крови, ммоль/л', 0.1, 150), platelets: number('Тромбоциты, × 10⁹/л', 0, 1000),
                examined: choice('Критерии проверены', { yes: 'Да' })
            },
            calculate(v, fields) {
                const major = v.major || [];
                const automatic = Object.entries({ respiratory: v.respiratory >= 30, cold: v.temperature < 36,
                    oxygen: v.pao2 != null && v.fio2 != null && 100 * v.pao2 / v.fio2 <= 250,
                    urea: v.urea != null && 2.8 * v.urea >= 20, platelets: v.platelets < 100 });
                const minor = [...new Set([...(v.minor || []), ...automatic.filter(([, matched]) => matched).map(([key]) => key)])];
                const severe = major.length >= 1 || minor.length >= 3;
                if (!severe && !v.examined) return incomplete('examined');
                return note(`АТО/АОИБ: ${major.length} больших, ${minor.length} малых. Критерии тяжёлой ВП ${severe ? 'выполнены' : 'не выполнены'}.`,
                    [...major.map(key => fields.major.checks[key]), ...minor.map(key => fields.minor.checks[key])].join(', '));
            }
        },
        appendicitis: {
            name: 'Подозрение на аппендицит', method: 'Альварадо / AIR',
            source: source('КР Минздрава РФ · 2023, приложение Г1 (AIR)', 'https://base.garant.ru/408167669/'),
            additionalSource: source('Публикация с критериями Альварадо', 'https://pmc.ncbi.nlm.nih.gov/articles/PMC5602313/'),
            related: [{ id: 'aas', label: 'Adult Appendicitis Score (AAS)' }, { id: 'ripasa', label: 'RIPASA' }],
            guide: ['Альварадо (0–10). По 2 балла за болезненность в правой подвздошной области и лейкоциты ≥10 × 10⁹/л. По 1 баллу за миграцию боли, анорексию, тошноту или рвоту, болезненность при отпускании руки, температуру ≥37,3 °C и нейтрофилы ≥75%.',
                'AIR (0–12). По 1 баллу за рвоту, боль в правой подвздошной области и температуру >38,5 °C. Раздражение брюшины даёт 1–3 балла по выраженности. По 1 или 2 балла добавляют лейкоциты (от 10 или 15 × 10⁹/л), нейтрофилы (от 70 или 85%) и СРБ (от 10 или 50 мг/л). Нижний и верхний пороги для одного показателя не суммируются.'],
            fields: {
                temperature: number('Температура, °C', 30, 45), whiteCells: number('Лейкоциты, × 10⁹/л', 0, 1000),
                neutrophils: number('Нейтрофилы, %', 0, 100), crp: number('СРБ, мг/л', 0, 1000),
                migration: choice('Миграция боли в правую подвздошную область'), anorexia: choice('Анорексия'),
                nausea: choice('Тошнота или рвота'), tenderness: choice('Болезненность справа в подвздошной области'),
                rebound: choice('Болезненность при отпускании руки'), vomiting: choice('Рвота'),
                pain: choice('Боль в правой подвздошной области'), peritoneum: choice('Раздражение брюшины', {
                    0: 'Нет', 1: 'Слабое', 2: 'Умеренное', 3: 'Сильное'
                })
            },
            calculate(v) {
                const shared = ['temperature', 'whiteCells', 'neutrophils'];
                const alvarado = [...shared, 'migration', 'anorexia', 'nausea', 'tenderness', 'rebound'];
                const air = [...shared, 'crp', 'vomiting', 'pain', 'peritoneum'];
                const results = [];
                if (has(v, alvarado)) results.push(score('Альварадо', 10, [
                    ['миграция боли', +positive(v.migration)], ['анорексия', +positive(v.anorexia)],
                    ['тошнота или рвота', +positive(v.nausea)], ['болезненность справа', positive(v.tenderness) ? 2 : 0],
                    ['болезненность при отпускании', +positive(v.rebound)], ['температура', +(v.temperature >= 37.3)],
                    ['лейкоциты', v.whiteCells >= 10 ? 2 : 0], ['нейтрофилы', +(v.neutrophils >= 75)]
                ]));
                if (has(v, air)) results.push(score('AIR', 12, [
                    ['рвота', +positive(v.vomiting)], ['боль справа', +positive(v.pain)],
                    ['раздражение брюшины', +v.peritoneum], ['температура', +(v.temperature > 38.5)],
                    ['лейкоциты', v.whiteCells >= 15 ? 2 : +(v.whiteCells >= 10)],
                    ['нейтрофилы', v.neutrophils >= 85 ? 2 : +(v.neutrophils >= 70)],
                    ['СРБ', v.crp >= 50 ? 2 : +(v.crp >= 10)]
                ], total => total <= 4 ? 'низкая вероятность' : total <= 8 ? 'неопределённая вероятность' : 'высокая вероятность'));
                return {
                    ...note(results.map(item => item.text).join(' '), results.map(item => item.reason).filter(Boolean).join(' · ')),
                    missing: [...new Set([...alvarado, ...air])]
                };
            }
        },
        burns: {
            name: 'Ожоговый шок у взрослых', method: 'Стартовый объём на первые 24 часа',
            source: source('КР Минздрава РФ · 2024, раздел 3.1.4', 'https://cr.minzdrav.gov.ru/view-cr/687_3'),
            related: [{ id: 'burnArea', label: 'Площадь ожога по правилу девяток' }, { id: 'lundBrowder', label: 'Диаграмма Лунда–Браудера' }],
            guide: ['Объём (мл) = 4 × масса тела (кг) × площадь ожога (% поверхности тела). Расчёт относится к первым 24 часам от момента травмы у взрослых с ожоговым шоком.',
                'Уже введённый объём отображается отдельно. Стартовую оценку уточняют по клинической динамике и диурезу.'],
            fields: {
                age: number('Возраст, лет', 18, 130, 1), weight: number('Масса тела, кг', 15, 400),
                area: number('Общая площадь ожога, % поверхности тела', 0.1, 100),
                injury: { label: 'Дата и время травмы (местное время)', type: 'datetime-local' },
                infused: number('Уже введено с момента травмы, мл', 0, 100000)
            },
            calculate(v) {
                if (!has(v, ['age', 'weight', 'area', 'injury', 'infused'])) return incomplete('age', 'weight', 'area', 'injury', 'infused');
                const injury = new Date(v.injury);
                const elapsed = Date.now() - injury.getTime();
                if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed >= 24 * 3600000) {
                    return { message: 'Для расчёта укажите время травмы в пределах последних 24 часов.' };
                }
                const estimate = Math.round(4 * v.weight * v.area);
                const time = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
                return note(`Ожоговый шок. Стартовый расчёт по КР РФ: ${estimate} мл за первые 24 ч от травмы.`,
                    `4 × ${v.weight} кг × ${v.area}% = ${estimate} мл. Травма ${time.format(injury)}. Уже введено ${v.infused} мл. Объём уточняется по клинической динамике и диурезу.`);
            }
        }
    };

    const factories = typeof module === 'undefined' ? scope.FillBARSClinicalFactories : [
        require('./clinical-respiratory'), require('./clinical-surgery'), require('./clinical-medicine')
    ];
    for (const factory of factories || []) Object.assign(tools, factory({ choice, number, note, positive, incomplete, has, source, score, pressure }));

    function suggest(icdCode) {
        const code = String(icdCode || '').trim().toUpperCase().replace(/^[КІИТЈ]/, letter => ({ К: 'K', І: 'I', И: 'I', Т: 'T', Ј: 'J' }[letter]));
        return [
            [/^I70\.2\b/, 'chronic'], [/^I74\.[2345]\b/, 'acute'], [/^I83\b/, 'ceap'],
            [/^K4[01]\b/, 'groin'], [/^K42\b/, 'primary'], [/^K43\.[012]\b/, 'incisional'],
            [/^K64\.[0-3]\b/, 'hemorrhoids'], [/^K64\.5\b/, 'thrombosis'],
            [/^J1[3-8]\b/, 'pneumonia'], [/^T(?:2[0-5]|3[01])\b/, 'burns'], [/^K35\b/, 'appendicitis'],
            [/^K81\.0\b/, 'cholecystitis'], [/^K80\.[03]\b/, 'cholangitis'], [/^K85\b/, 'bisap'], [/^K57\b/, 'hinchey'],
            [/^I26\b/, 'wellsPe'], [/^I48\b/, 'cha'], [/^I6[34]\b/, 'nihss'], [/^N17\b/, 'aki'], [/^K92\.[012]\b/, 'blatchford']
        ].find(([pattern, id]) => pattern.test(code) && tools[id])?.[1] || '';
    }

    const api = { tools, suggest };
    scope.FillBARSClinicalTools = api;
    if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
