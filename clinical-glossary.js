(() => {
    'use strict';

    const strokeRiskFactors = [
        'Congestive heart failure, Hypertension, Age ≥75 years, Diabetes, prior Stroke or thromboembolism, Vascular disease, Age 65–74 years',
        'сердечная недостаточность, гипертензия, возраст от 75 лет, диабет, инсульт или тромбоэмболия в анамнезе, сосудистое заболевание, возраст 65–74 года'
    ];
    const definitions = {
        AAS: ['Adult Appendicitis Score', 'шкала аппендицита у взрослых'],
        ACC: ['American College of Cardiology', 'Американская коллегия кардиологов'],
        ACCP: ['American College of Chest Physicians', 'Американская коллегия торакальных врачей'],
        'ADJUST-PE': ['Age-Adjusted D-dimer Cutoff Levels to Rule Out Pulmonary Embolism', 'исследование возрастного порога D-димера для исключения тромбоэмболии лёгочной артерии'],
        AHA: ['American Heart Association', 'Американская ассоциация сердца'],
        AHS: ['Americas Hernia Society', 'Американское общество герниологов'],
        AIR: ['Appendicitis Inflammatory Response', 'шкала воспалительной реакции при аппендиците'],
        ASA: ['American Society of Anesthesiologists Physical Status Classification', 'классификация физического статуса Американского общества анестезиологов'],
        ATS: ['American Thoracic Society', 'Американское торакальное общество'],
        BISAP: ['Bedside Index for Severity in Acute Pancreatitis', 'шкала ранней оценки тяжести острого панкреатита'],
        BUN: ['Blood Urea Nitrogen', 'азот мочевины крови'],
        'CAM-ICU': ['Confusion Assessment Method for the Intensive Care Unit', 'метод оценки делирия в реанимации'],
        CEAP: ['Clinical, Etiological, Anatomical and Pathophysiological classification', 'классификация по клиническим проявлениям, этиологии, анатомии и патофизиологии'],
        'CHA₂DS₂-VA': strokeRiskFactors,
        'CHA₂DS₂-VASc': [strokeRiskFactors[0] + ', Sex category', strokeRiskFactors[1] + ', категория пола'],
        VASc: ['Vascular disease, Age 65–74 years, Sex category', 'сосудистое заболевание, возраст 65–74 года, категория пола'],
        'CRB-65': ['Confusion, Respiratory rate, Blood pressure, age ≥65 years', 'нарушение сознания, частота дыхания, артериальное давление, возраст от 65 лет'],
        'CURB-65': ['Confusion, Urea, Respiratory rate, Blood pressure, age ≥65 years', 'нарушение сознания, мочевина, частота дыхания, артериальное давление, возраст от 65 лет'],
        EACTS: ['European Association for Cardio-Thoracic Surgery', 'Европейская ассоциация кардиоторакальной хирургии'],
        EHS: ['European Hernia Society', 'Европейское общество герниологов'],
        ESAIC: ['European Society of Anaesthesiology and Intensive Care', 'Европейское общество анестезиологии и интенсивной терапии'],
        ESC: ['European Society of Cardiology', 'Европейское общество кардиологов'],
        ESGE: ['European Society of Gastrointestinal Endoscopy', 'Европейское общество гастроинтестинальной эндоскопии'],
        FEU: ['Fibrinogen Equivalent Units', 'единицы, эквивалентные фибриногену'],
        'FiO₂': ['Fraction of inspired oxygen', 'доля кислорода во вдыхаемой смеси'],
        'HAS-BLED': [
            'Hypertension, Abnormal renal or liver function, Stroke, Bleeding, Labile INR, Elderly, Drugs or alcohol',
            'гипертензия, нарушения функции почек или печени, инсульт, кровотечение, лабильное международное нормализованное отношение, пожилой возраст, лекарства или алкоголь'
        ],
        HRS: ['Heart Rhythm Society', 'Общество сердечного ритма'],
        IDSA: ['Infectious Diseases Society of America', 'Американское общество по инфекционным болезням'],
        IMPACT: ['Interhospital Multi-disciplinary Programme on Antimicrobial ChemoTherapy', 'межбольничная междисциплинарная программа антимикробной химиотерапии'],
        KDIGO: ['Kidney Disease: Improving Global Outcomes', 'международная инициатива по улучшению исходов заболеваний почек'],
        NEWS2: ['National Early Warning Score 2', 'национальная шкала раннего выявления ухудшения, версия 2'],
        NICE: ['National Institute for Health and Care Excellence', 'Национальный институт здоровья и совершенствования медицинской помощи Великобритании'],
        NIH: ['National Institutes of Health', 'Национальные институты здоровья США'],
        NIHSS: ['National Institutes of Health Stroke Scale', 'шкала тяжести инсульта Национальных институтов здоровья США'],
        NINDS: ['National Institute of Neurological Disorders and Stroke', 'Национальный институт неврологических расстройств и инсульта США'],
        'PaCO₂': ['Arterial partial pressure of carbon dioxide', 'парциальное давление углекислого газа в артериальной крови'],
        'PaO₂': ['Arterial partial pressure of oxygen', 'парциальное давление кислорода в артериальной крови'],
        pH: ['Measure of acidity', 'показатель кислотности'],
        PORT: ['Pneumonia Patient Outcomes Research Team', 'исследовательская группа по исходам пневмонии'],
        PSI: ['Pneumonia Severity Index', 'индекс тяжести пневмонии'],
        PULP: ['Peptic Ulcer Perforation', 'шкала риска при перфорации пептической язвы'],
        RAM: ['Risk Assessment Model', 'модель оценки риска'],
        RASS: ['Richmond Agitation–Sedation Scale', 'Ричмондская шкала возбуждения и седации'],
        RCRI: ['Revised Cardiac Risk Index', 'пересмотренный индекс кардиального риска'],
        RIPASA: ['Raja Isteri Pengiran Anak Saleha Appendicitis Score', 'шкала аппендицита, названная по больнице в Брунее'],
        SCCM: ['Society of Critical Care Medicine', 'Общество медицины критических состояний'],
        SIRS: ['Systemic Inflammatory Response Syndrome', 'синдром системной воспалительной реакции'],
        'SMART-COP': [
            'Systolic blood pressure, Multilobar involvement, Albumin, Respiratory rate, Tachycardia, Confusion, Oxygenation, arterial pH',
            'систолическое давление, мультилобарная инфильтрация, альбумин, частота дыхания, тахикардия, спутанность сознания, оксигенация, кислотность артериальной крови'
        ],
        SOFA: ['Sequential Organ Failure Assessment', 'последовательная оценка органной недостаточности'],
        'SpO₂': ['Peripheral oxygen saturation', 'насыщение крови кислородом по данным пульсоксиметрии'],
        SVS: ['Society for Vascular Surgery', 'Общество сосудистой хирургии'],
        'TcPO₂': ['Transcutaneous partial pressure of oxygen', 'транскутанное парциальное давление кислорода'],
        TG18: ['Tokyo Guidelines 2018', 'Токийские рекомендации 2018 года'],
        TTR: ['Time in therapeutic range', 'доля времени в терапевтическом диапазоне'],
        WIfI: ['Wound, Ischemia, foot Infection', 'рана, ишемия и инфекция стопы'],
        WSES: ['World Society of Emergency Surgery', 'Всемирное общество экстренной хирургии'],
        mRS: ['modified Rankin Scale', 'модифицированная шкала Рэнкина'],
        АВК: 'антагонисты витамина К',
        АГ: 'артериальная гипертензия',
        АД: 'артериальное давление',
        АЛТ: 'аланинаминотрансфераза',
        АОИБ: 'Американское общество по инфекционным болезням',
        АСТ: 'аспартатаминотрансфераза',
        АТО: 'Американское торакальное общество',
        ВГН: 'верхняя граница нормы',
        ВП: 'внебольничная пневмония',
        ВТЭО: 'венозные тромбоэмболические осложнения',
        ГГТ: 'гамма-глутамилтрансфераза',
        ДАД: 'диастолическое артериальное давление',
        ЖКТ: 'желудочно-кишечный тракт',
        ЗПТ: 'заместительная почечная терапия',
        ИВЛ: 'искусственная вентиляция лёгких',
        ИМТ: 'индекс массы тела',
        КР: 'клинические рекомендации',
        КТ: 'компьютерная томография',
        ЛЖ: 'левый желудочек',
        МНО: 'международное нормализованное отношение',
        НПВП: 'нестероидные противовоспалительные препараты',
        ОПП: 'острое повреждение почек',
        ОРДС: 'острый респираторный дистресс-синдром',
        ОРИТ: 'отделение реанимации и интенсивной терапии',
        ПТ: 'поверхность тела',
        РФ: 'Российская Федерация',
        САД: 'систолическое артериальное давление',
        СПИД: 'синдром приобретённого иммунодефицита',
        СРБ: 'С-реактивный белок',
        ТВП: 'тяжёлая внебольничная пневмония',
        ТГВ: 'тромбоз глубоких вен',
        ТИА: 'транзиторная ишемическая атака',
        ТЭЛА: 'тромбоэмболия лёгочной артерии',
        УЗИ: 'ультразвуковое исследование',
        ФП: 'фибрилляция предсердий',
        ЧДД: 'частота дыхательных движений',
        ЧСС: 'частота сердечных сокращений',
        ШКГ: 'шкала комы Глазго',
        ЩФ: 'щелочная фосфатаза'
    };
    const alternatives = Object.keys(definitions).sort((a, b) => b.length - a.length)
        .map(key => key.replaceAll('-', '[-‐‑–]')).join('|');
    const abbreviation = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, 'gu');

    globalThis.FillBARSClinicalHelp = tool => {
        const explained = new Set();
        function explain(text) {
            return text.replace(abbreviation, term => {
                const key = term.replace(/[‐‑–]/g, '-');
                if (explained.has(key)) return term;
                explained.add(key);
                const definition = definitions[key];
                return `${term} (${Array.isArray(definition) ? definition.join(' / ') : definition})`;
            });
        }

        const method = explain(tool.method);
        const guide = tool.guide.map(explain);
        const references = [tool.source, tool.additionalSource, ...(tool.additionalSources || [])].filter(Boolean)
            .map(reference => ({ ...reference, label: explain(reference.label) }));
        const terms = [];
        const captions = [tool.name, ...Object.values(tool.fields).flatMap(field =>
            [field.label, ...Object.values(field.options || {}), ...Object.values(field.checks || {})])];
        for (const caption of captions) {
            for (const [term] of caption.matchAll(abbreviation)) {
                const entry = explain(term);
                if (entry !== term) terms.push(entry);
            }
        }
        return { method, guide, references, terms };
    };
})();
