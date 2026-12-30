//! Who needs the user, as the menu bar icon shows it: a count next to the icon and, in its menu, the
//! agents by project. The interface builds the list from Inbox; here it only becomes menu items.

use serde::{Deserialize, Serialize};

/// The projects with agents that need the user, in the order of the project list.
pub type Attention = Vec<Project>;

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub name: String,
    pub agents: Vec<Agent>,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    pub agent_id: String,
    pub action_id: String,
    pub name: String,
    pub reason: String,
}

/// What choosing an agent sends back to the interface. Without an item, the island opens the
/// conversation of the agent.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    pub agent_id: String,
    pub action_id: Option<String>,
}

#[derive(Debug, PartialEq)]
pub enum Entry {
    /// A title that cannot be chosen.
    Project(String),
    Agent {
        id: String,
        label: String,
    },
}

const AGENT: &str = "agent:";

/// The menu items and what each agent opens. Menu ids carry only a position, never text from the
/// interface.
pub fn entries(projects: &Attention) -> (Vec<Entry>, Vec<Choice>) {
    let mut entries = Vec::new();
    let mut choices = Vec::new();
    for project in projects.iter().filter(|project| !project.agents.is_empty()) {
        entries.push(Entry::Project(project.name.clone()));
        for agent in &project.agents {
            entries.push(Entry::Agent {
                id: format!("{AGENT}{}", choices.len()),
                label: format!("{} · {}", agent.name, agent.reason),
            });
            choices.push(Choice {
                agent_id: agent.agent_id.clone(),
                action_id: Some(agent.action_id.clone()),
            });
        }
    }
    (entries, choices)
}

/// The position of the agent that a menu id names, if it names one.
pub fn position(id: &str) -> Option<usize> {
    id.strip_prefix(AGENT)?.parse().ok()
}

/// The text next to the icon: how many agents need the user, and nothing when none does.
pub fn title(projects: &Attention) -> Option<String> {
    let count: usize = projects.iter().map(|project| project.agents.len()).sum();
    (count > 0).then(|| count.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn agent(id: &str, name: &str, reason: &str) -> Agent {
        Agent {
            agent_id: id.into(),
            action_id: format!("action-{id}"),
            name: name.into(),
            reason: reason.into(),
        }
    }

    fn sample() -> Attention {
        vec![
            Project {
                name: "Agentango".into(),
                agents: vec![
                    agent("a", "Backend", "Approval required"),
                    agent("b", "DevOps", "Asks a question"),
                ],
            },
            Project {
                name: "Empty".into(),
                agents: vec![],
            },
            Project {
                name: "BrainBro".into(),
                agents: vec![agent("c", "Dev 1", "Blocked")],
            },
        ]
    }

    #[test]
    fn the_menu_lists_agents_under_their_project() {
        let (entries, choices) = entries(&sample());
        assert_eq!(
            entries,
            [
                Entry::Project("Agentango".into()),
                Entry::Agent {
                    id: "agent:0".into(),
                    label: "Backend · Approval required".into()
                },
                Entry::Agent {
                    id: "agent:1".into(),
                    label: "DevOps · Asks a question".into()
                },
                Entry::Project("BrainBro".into()),
                Entry::Agent {
                    id: "agent:2".into(),
                    label: "Dev 1 · Blocked".into()
                },
            ]
        );
        assert_eq!(
            choices[2],
            Choice {
                agent_id: "c".into(),
                action_id: Some("action-c".into())
            }
        );
    }

    #[test]
    fn a_menu_id_names_the_position_of_its_agent() {
        assert_eq!(position("agent:2"), Some(2));
        assert_eq!(position("open"), None);
        assert_eq!(position("agent:x"), None);
    }

    #[test]
    fn the_count_shows_only_when_someone_needs_the_user() {
        assert_eq!(title(&sample()).as_deref(), Some("3"));
        assert_eq!(title(&Attention::default()), None);
    }

    #[test]
    fn the_interface_sends_camel_case() {
        let projects: Attention = serde_json::from_str(
            r#"[{"name":"P","agents":[{"agentId":"a","actionId":"x","name":"N","reason":"R"}]}]"#,
        )
        .unwrap();
        assert_eq!(projects[0].agents[0].action_id, "x");
        assert_eq!(
            serde_json::to_value(Choice {
                agent_id: "a".into(),
                action_id: Some("x".into())
            })
            .unwrap(),
            serde_json::json!({"agentId": "a", "actionId": "x"})
        );
    }
}
