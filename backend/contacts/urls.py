from django.urls import path

from contacts import views

urlpatterns = [
    path("contacts", views.contacts_collection, name="contacts"),
]
