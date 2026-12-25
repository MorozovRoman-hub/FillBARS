# Локальное распознавание

В состав расширения входят Tesseract.js 7.0.0 (dist/tesseract.min.js и worker.min.js), tesseract.js-core 7.0.0 (SIMD LSTM), модель rus.traineddata из tessdata_fast и @zxing/library 0.21.3 (umd/index.min.js). Лицензия Apache 2.0 приведена в LICENSE-core и zxing/LICENSE. Уведомления для сборок находятся в *.LICENSE.txt.

- https://github.com/naptha/tesseract.js
- https://github.com/naptha/tesseract.js-core
- https://github.com/tesseract-ocr/tessdata_fast/blob/main/rus.traineddata
- https://registry.npmjs.org/@zxing/library/-/library-0.21.3.tgz

Скрипты и модель берутся из каталога расширения. В manifest.json разрешён запуск локального WebAssembly. Для проверки разбора без фотографий запустите node tests/label-ocr-check.js из папки FillBARS.
