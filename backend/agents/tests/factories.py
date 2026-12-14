from django.utils import timezone

from agents.models import Agent, Project, Repository, Session


def create_domain(name="Alpha"):
    slug = name.lower().replace(" ", "-")
    project = Project.objects.create(name=name, slug=slug)
    repository = Repository.objects.create(
        project=project, name=f"{slug}-repo", local_path=f"/tmp/{slug}"
    )
    agent = Agent.objects.create(
        project=project,
        repository=repository,
        name=f"{name} agent",
        provider="Simulator",
    )
    session = Session.objects.create(
        project=project,
        agent=agent,
        provider="Simulator",
        origin="simulated",
        status="running",
        started_at=timezone.now(),
    )
    return project, repository, agent, session


def end_session(session):
    Session.objects.filter(id=session.id).update(status="cancelled", ended_at=timezone.now())
