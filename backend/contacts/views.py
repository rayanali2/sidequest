from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.request import Request
from rest_framework.response import Response

from contacts.models import Contact
from contacts.services import delete_contacts

DeleteResult = inline_serializer(
    name="ContactsDeleted",
    fields={"deleted": serializers.IntegerField(), "escalated_routes": serializers.IntegerField()},
)


@extend_schema(
    operation_id="contacts_delete",
    parameters=[
        OpenApiParameter("source", OpenApiTypes.STR, enum=Contact.Source.values, description="Only this source")
    ],
    responses=DeleteResult,
)
@api_view(["DELETE"])
def contacts_collection(request: Request) -> Response:
    """Delete my contacts: all of them, or one source (GOOGLE, LINKEDIN, CSV, MANUAL). Hard delete."""
    source = request.query_params.get("source")
    if source and source not in Contact.Source.values:
        raise ValidationError({"source": [f"Must be one of {', '.join(Contact.Source.values)}."]})
    return Response(delete_contacts(request.user, source))
