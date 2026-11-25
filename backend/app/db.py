from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from app.config import settings

engine = create_engine(settings.database_url)
# a session is one conversation with a database
SessionLocal = sessionmaker(bind=engine)


# base will be the parent of every model so SQLAlchemy can keep a list of all the tables
class Base(DeclarativeBase):
    pass


def get_db():
    with SessionLocal() as db:
        # fastAPI will call this to get the db session which will be lended to the route then closed afterward
        yield db
