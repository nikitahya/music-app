# Music App

Музыкальное веб-приложение на Flask.

## Возможности

- регистрация пользователей
- авторизация
- личная страница
- музыкальный плеер
- хранение данных в SQLite

## Стек

- Python
- Flask
- SQLite
- Docker
- HTML / JS

## Запуск

```bash
pip install -r requirements.txt
python app.py

## Docker
docker build -t music_app .
docker run -p 5000:5000 music_app
