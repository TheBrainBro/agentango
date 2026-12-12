from django.core.exceptions import ValidationError
from django.test import TestCase

from agents.models import Environment, EnvironmentGraph, EnvironmentTransition

from .factories import create_domain


class EnvironmentGraphTests(TestCase):
    def test_directed_environment_graph(self):
        project, _, _, _ = create_domain()
        graph = EnvironmentGraph.objects.create(project=project, name="Delivery")
        develop = Environment.objects.create(
            project=project, graph=graph, key="develop", name="Develop"
        )
        production = Environment.objects.create(
            project=project, graph=graph, key="production", name="Production"
        )

        transition = EnvironmentTransition(
            project=project,
            graph=graph,
            source=develop,
            target=production,
            name="Promote",
        )
        transition.full_clean()
        transition.save()

        self.assertTrue(transition.requires_approval)

    def test_transition_rejects_cross_project_endpoint(self):
        first = create_domain("First")
        second = create_domain("Second")
        graph = EnvironmentGraph.objects.create(project=first[0], name="Delivery")
        source = Environment.objects.create(
            project=first[0], graph=graph, key="develop", name="Develop"
        )
        other_graph = EnvironmentGraph.objects.create(project=second[0], name="Delivery")
        target = Environment.objects.create(
            project=second[0], graph=other_graph, key="production", name="Production"
        )
        transition = EnvironmentTransition(
            project=first[0], graph=graph, source=source, target=target, name="Invalid"
        )

        with self.assertRaises(ValidationError):
            transition.full_clean()

    def test_transition_rejects_self_reference(self):
        project, _, _, _ = create_domain()
        graph = EnvironmentGraph.objects.create(project=project, name="Delivery")
        environment = Environment.objects.create(
            project=project, graph=graph, key="develop", name="Develop"
        )
        transition = EnvironmentTransition(
            project=project,
            graph=graph,
            source=environment,
            target=environment,
            name="Invalid",
        )

        with self.assertRaises(ValidationError):
            transition.full_clean()
